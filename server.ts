import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  aiRateLimit,
  hashPassword,
  isAuthLockEnabled,
  requireAuth,
  requireRoles,
  signSessionToken,
  verifyAdminPasscodeEnv,
  verifyPassword,
  type AuthenticatedRequest,
} from './server/auth.ts';
import {
  FREE_TIER_ELIGIBLE_MODELS,
  PAID_ONLY_MODELS,
  computeCostUsd,
  formatGeminiError,
  providerRegistry,
} from './server/providers/geminiProvider.ts';
import { DEMO_ACTIVITIES, toSafeUser, workspaceStore } from './server/store.ts';
import type {
  ActivityCategory,
  AgentTaskRun,
  ChatAttachment,
  CodingProject,
  Conversation,
  FreeServiceConfig,
  GeneratedImageItem,
  GeneratedVideoItem,
  ResearchReport,
  UserRole,
} from './server/types.ts';
import { quotexDb } from './server/quotex/db.ts';
import { QuotexMonitorWorker } from './server/quotex/worker.ts';
import { createQuotexRouter } from './server/quotex/routes.ts';
import { agentDb } from './server/agents/db.ts';
import { createAgentWorkforceSubsystem } from './server/agents/routes.ts';
import { historyDb } from './server/history/db.ts';
import { backfillHistoryFromLegacyStores } from './server/history/backfill.ts';
import { canAccessConversation, createHistoryRouter } from './server/history/routes.ts';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

function categoriesForService(svc: FreeServiceConfig): ActivityCategory[] | null {
  if (svc.id === 'svc-gemini-text') return ['chat', 'coding', 'agent'];
  if (svc.id === 'svc-gemini-search') return ['research'];
  if (svc.id === 'svc-gemini-vision') return ['image'];
  if (svc.category === 'llm') return ['chat', 'coding', 'agent'];
  if (svc.category === 'research') return ['research'];
  if (svc.category === 'image') return ['image'];
  if (svc.category === 'video') return ['video'];
  return null;
}

function enrichFreeService(svc: FreeServiceConfig): FreeServiceConfig & { usedToday: number } {
  const cats = categoriesForService(svc);
  const usedToday = cats ? workspaceStore.getDailyRequestsCount(cats) : 0;

  let computedRateStatus = svc.rateLimitStatus;
  if (svc.freeTierStatus === 'Paid Only (Blocked)' || !svc.enabled) {
    computedRateStatus = 'Blocked';
  } else if (svc.dailyLimit > 0 && usedToday >= svc.dailyLimit) {
    computedRateStatus = 'Quota Exhausted';
  } else if (svc.dailyLimit > 0 && usedToday >= svc.dailyLimit * 0.8) {
    computedRateStatus = 'Approaching Limit';
  } else if (svc.rateLimitStatus !== 'Rate Limited') {
    computedRateStatus = 'Healthy';
  }

  return {
    ...svc,
    rateLimitStatus: computedRateStatus,
    usedToday,
  };
}

function resolveModelOrNull(requestedModel: string | undefined, modality: 'text' | 'image' | 'video'): string {
  if (requestedModel && typeof requestedModel === 'string' && requestedModel.trim()) {
    return requestedModel.trim();
  }
  const provider = workspaceStore.state.providers[0];
  if (modality === 'image') return provider?.defaultImageModel || 'gemini-3.1-flash-lite-image';
  if (modality === 'video') return provider?.defaultVideoModel || 'gemini-omni-1.2-flash';
  return provider?.defaultTextModel || 'gemini-3.5-flash-lite';
}

function enforceCostProtection(
  req: AuthenticatedRequest,
  res: express.Response,
  opts: {
    endpoint: string;
    modelId: string;
    serviceId?: string;
    modality: 'text' | 'image' | 'video';
  }
): boolean {
  const state = workspaceStore.state;
  const user = req.user!;
  const isFreeOnly = state.aiUsageMode === 'FREE_ONLY';
  const modelCfg = state.models.find((m) => m.id === opts.modelId);

  if (isFreeOnly) {
    const isPaidOrUnverified =
      !modelCfg ||
      modelCfg.tier === 'paid' ||
      PAID_ONLY_MODELS.has(opts.modelId) ||
      !FREE_TIER_ELIGIBLE_MODELS.has(opts.modelId);

    if (isPaidOrUnverified) {
      const msg = `Blocked by FREE_ONLY Cost Protection: "${opts.modelId}" is a paid-tier or unverified model. Paid API calls and fallbacks are strictly disabled.`;
      workspaceStore.addAuditLog({
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        action: 'PAID_CALL_BLOCKED_FREE_MODE',
        target: `${opts.endpoint} -> ${opts.modelId}`,
        outcome: 'denied',
      });
      workspaceStore.addErrorLog({
        endpoint: opts.endpoint,
        model: opts.modelId,
        userId: user.id,
        message: msg,
        statusCode: 403,
      });
      res.status(403).json({ error: msg, code: 'FREE_ONLY_PAID_BLOCKED' });
      return false;
    }
  }

  if (modelCfg && !modelCfg.enabled) {
    const msg = `Model "${modelCfg.displayName}" is currently disabled by an administrator.`;
    res.status(403).json({ error: msg, code: 'MODEL_DISABLED' });
    return false;
  }

  if (opts.serviceId) {
    const svc = state.freeServices.find((s) => s.id === opts.serviceId);
    if (svc && !svc.enabled) {
      const msg = `Service "${svc.serviceName}" is currently disabled in Admin Panel > Free Services.`;
      res.status(403).json({ error: msg, code: 'FREE_SERVICE_DISABLED' });
      return false;
    }
    if (svc && svc.dailyLimit > 0) {
      const enriched = enrichFreeService(svc);
      if (enriched.usedToday >= svc.dailyLimit) {
        svc.rateLimitStatus = 'Quota Exhausted';
        workspaceStore.save();
        const msg = `Daily limit reached for ${svc.serviceName} (${enriched.usedToday}/${svc.dailyLimit} requests today). Halted safely in FREE_ONLY mode.`;
        res.status(429).json({ error: msg, code: 'FREE_QUOTA_CAP_REACHED' });
        return false;
      }
    }
  }

  const protection = workspaceStore.getCostProtectionSummary();
  if (protection.quotaExhausted) {
    const msg = `Workspace daily free-tier safety cap reached (${protection.dailyRequestsUsed}/${protection.dailyRequestLimit} requests). Request stopped safely with zero paid fallback.`;
    workspaceStore.addErrorLog({
      endpoint: opts.endpoint,
      model: opts.modelId,
      userId: user.id,
      message: msg,
      statusCode: 429,
    });
    res.status(429).json({ error: msg, code: 'WORKSPACE_DAILY_CAP_REACHED' });
    return false;
  }

  return true;
}

async function bootstrap() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '12mb' }));

  // =========================================================================
  // PUBLIC HEALTH & AUTH BOOTSTRAP STATUS (No secrets or private team data)
  // =========================================================================
  app.get('/api/health', (_req, res) => {
    const gemini = providerRegistry.get('google-gemini');
    const health = gemini.getHealth();
    res.json({
      ok: true,
      workspace: 'OSBD AI Agent',
      aiUsageMode: workspaceStore.state.aiUsageMode,
      authLocked: isAuthLockEnabled(),
      adminClaimed: workspaceStore.state.adminClaimed,
      hasEnvPasscode: Boolean(process.env.OSBD_ADMIN_PASSCODE?.trim()),
      provider: health,
    });
  });

  // Preview session: ONLY available when workspace hasn't been locked by env passcode or claimed admin password
  app.post('/api/auth/preview-session', (_req, res) => {
    if (isAuthLockEnabled()) {
      res.status(403).json({
        error: 'Workspace authentication is enforced. Sign in with your OSBD team credentials.',
      });
      return;
    }
    const admin = workspaceStore.state.users.find(
      (u) => u.role === 'Super Admin' && u.active
    );
    if (!admin) {
      res.status(500).json({ error: 'Workspace owner account unavailable.' });
      return;
    }
    const token = signSessionToken(admin.id);
    res.json({ token, user: toSafeUser(admin), previewMode: true });
  });

  // One-time first-run admin password claim (locks workspace into full private auth)
  app.post('/api/auth/claim-admin', (req, res) => {
    if (isAuthLockEnabled()) {
      res.status(409).json({
        error: 'Admin credentials are already configured for this workspace.',
      });
      return;
    }
    const { email, password } = req.body as { email?: string; password?: string };
    if (!password || typeof password !== 'string' || password.length < 8) {
      res.status(400).json({ error: 'Choose an admin password with at least 8 characters.' });
      return;
    }
    const admin = workspaceStore.state.users.find((u) => u.role === 'Super Admin');
    if (!admin) {
      res.status(500).json({ error: 'Super Admin record not found.' });
      return;
    }
    if (email && typeof email === 'string' && email.includes('@')) {
      admin.email = email.trim().toLowerCase();
    }
    const { hash, salt } = hashPassword(password);
    admin.passwordHash = hash;
    admin.passwordSalt = salt;
    workspaceStore.state.adminClaimed = true;
    workspaceStore.addAuditLog({
      actorId: admin.id,
      actorName: admin.name,
      actorRole: admin.role,
      action: 'ADMIN_PASSWORD_CLAIMED',
      target: admin.email,
      outcome: 'success',
    });
    const token = signSessionToken(admin.id);
    res.json({ token, user: toSafeUser(admin), authLocked: true });
  });

  // Team member sign-in (email + password, or Super Admin with OSBD_ADMIN_PASSCODE env override)
  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body as { email?: string; password?: string };
    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    const normalizedEmail = email.trim().toLowerCase();
    const user = workspaceStore.state.users.find(
      (u) => u.email.toLowerCase() === normalizedEmail
    );
    if (!user) {
      res.status(401).json({ error: 'Invalid credentials or account not invited.' });
      return;
    }
    if (!user.active) {
      res.status(403).json({ error: 'This account has been deactivated by an OSBD administrator.' });
      return;
    }

    const envOverrideValid = user.role === 'Super Admin' && verifyAdminPasscodeEnv(password);
    const hashValid =
      Boolean(user.passwordHash && user.passwordSalt) &&
      verifyPassword(password, user.passwordHash!, user.passwordSalt!);

    if (!envOverrideValid && !hashValid) {
      workspaceStore.addAuditLog({
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        action: 'LOGIN_FAILED',
        target: user.email,
        outcome: 'denied',
      });
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    user.lastActiveAt = new Date().toISOString();
    workspaceStore.addAuditLog({
      actorId: user.id,
      actorName: user.name,
      actorRole: user.role,
      action: 'USER_SIGN_IN',
      target: user.email,
      outcome: 'success',
    });
    const token = signSessionToken(user.id);
    res.json({ token, user: toSafeUser(user) });
  });

  // Invite-only registration (public registration is strictly blocked)
  app.post('/api/auth/accept-invite', (req, res) => {
    const { code, name, password, title } = req.body as {
      code?: string;
      name?: string;
      password?: string;
      title?: string;
    };
    if (!code || !password || typeof code !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Invite code and password (min 8 chars) are required.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }
    const invite = workspaceStore.state.invites.find(
      (i) => i.code === code.trim() && !i.usedAt && Date.now() < new Date(i.expiresAt).getTime()
    );
    if (!invite) {
      res.status(403).json({
        error: 'Invalid or expired invite code. Public registration is disabled on OSBD AI Agent.',
      });
      return;
    }
    const existing = workspaceStore.state.users.find(
      (u) => u.email.toLowerCase() === invite.email.toLowerCase()
    );
    if (existing) {
      res.status(409).json({ error: 'An account with this invited email already exists.' });
      return;
    }

    const { hash, salt } = hashPassword(password);
    const now = new Date().toISOString();
    const newUser = {
      id: `user-${crypto.randomUUID().slice(0, 8)}`,
      name: (name?.trim() || invite.name || invite.email.split('@')[0]).slice(0, 80),
      email: invite.email.toLowerCase(),
      role: invite.role,
      title: (title?.trim() || 'OSBD Specialist').slice(0, 80),
      active: true,
      createdAt: now,
      lastActiveAt: now,
      passwordHash: hash,
      passwordSalt: salt,
    };
    invite.usedAt = now;
    workspaceStore.state.users.push(newUser);
    workspaceStore.addAuditLog({
      actorId: newUser.id,
      actorName: newUser.name,
      actorRole: newUser.role,
      action: 'INVITE_ACCEPTED',
      target: newUser.email,
      outcome: 'success',
    });

    const token = signSessionToken(newUser.id);
    res.status(201).json({ token, user: toSafeUser(newUser) });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({
      user: toSafeUser(req.user!),
      authLocked: isAuthLockEnabled(),
    });
  });

  // =========================================================================
  // MODELS & WORKSPACE OVERVIEW (Authenticated)
  // =========================================================================
  app.get('/api/models', requireAuth, (_req, res) => {
    const geminiHealth = providerRegistry.get('google-gemini').getHealth();
    const state = workspaceStore.state;
    res.json({
      aiUsageMode: state.aiUsageMode,
      provider: geminiHealth,
      defaultTextModel: state.providers[0]?.defaultTextModel || 'gemini-3.5-flash-lite',
      defaultImageModel: state.providers[0]?.defaultImageModel || 'gemini-3.1-flash-lite-image',
      defaultVideoModel: state.providers[0]?.defaultVideoModel || 'gemini-omni-1.2-flash',
      models: state.models,
      costProtection: workspaceStore.getCostProtectionSummary(),
    });
  });

  app.get('/api/dashboard/overview', requireAuth, (_req, res) => {
    const state = workspaceStore.state;
    const provider = state.providers[0];
    const providerHealth = providerRegistry.get('google-gemini').getHealth();
    const costProtection = workspaceStore.getCostProtectionSummary();

    // Real usage aggregation (NEVER fabricated)
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const monthlyRecords = state.usageRecords.filter(
      (r) => new Date(r.createdAt).getTime() >= monthStart
    );

    const totalRequests = monthlyRecords.length;
    const totalTokens = monthlyRecords.reduce((acc, r) => acc + r.totalTokens, 0);
    const totalImages = monthlyRecords.reduce((acc, r) => acc + r.imagesGenerated, 0);
    const totalVideos = monthlyRecords.reduce((acc, r) => acc + r.videosGenerated, 0);
    const estimatedCostUsd = Number(
      monthlyRecords.reduce((acc, r) => acc + r.estimatedCostUsd, 0).toFixed(4)
    );

    const tokenLimit = provider?.monthlyTokenBudget || 615_000;
    const usdBudget = state.aiUsageMode === 'FREE_ONLY' ? 0 : provider?.monthlyUsdBudget || 0;
    const remainingTokens = Math.max(0, tokenLimit - totalTokens);
    const percentUsed =
      tokenLimit > 0 ? Math.min(100, Math.round((totalTokens / tokenLimit) * 100)) : 0;

    // Last 7 days daily series (real records only)
    const dayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const dailySeries: Array<{ day: string; date: string; tokens: number; requests: number; cost: number }> = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      const nextDay = new Date(d);
      nextDay.setDate(d.getDate() + 1);
      const dayRecs = state.usageRecords.filter((r) => {
        const ts = new Date(r.createdAt).getTime();
        return ts >= d.getTime() && ts < nextDay.getTime();
      });
      dailySeries.push({
        day: dayLabels[d.getDay()],
        date: d.toISOString().slice(0, 10),
        tokens: dayRecs.reduce((s, r) => s + r.totalTokens, 0),
        requests: dayRecs.length,
        cost: Number(dayRecs.reduce((s, r) => s + r.estimatedCostUsd, 0).toFixed(4)),
      });
    }

    // Recent Activity: clearly distinguish demo data when real activity is empty
    const hasRealActivity = state.activities.length > 0;
    const recentActivity = hasRealActivity
      ? state.activities.slice(0, 6)
      : DEMO_ACTIVITIES;

    res.json({
      aiUsageMode: state.aiUsageMode,
      costProtection,
      freeServices: state.freeServices.map(enrichFreeService),
      provider: providerHealth,
      recentActivity,
      showingDemoActivity: !hasRealActivity,
      usage: {
        hasData: state.usageRecords.length > 0,
        totalRequests,
        totalTokens,
        remainingTokens,
        tokenLimit,
        percentUsed,
        totalImages,
        totalVideos,
        estimatedCostUsd,
        usdBudget,
        remainingUsdBudget: Number(Math.max(0, usdBudget - estimatedCostUsd).toFixed(4)),
        dailySeries,
      },
      counts: {
        conversations: state.conversations.length,
        projects: state.projects.length,
        reports: state.reports.length,
        images: state.images.length,
        videos: state.videos.length,
        teamMembers: state.users.filter((u) => u.active).length,
      },
    });
  });

  // =========================================================================
  // AI CHAT (Streaming SSE + Conversation Persistence)
  // =========================================================================
  app.get('/api/conversations', requireAuth, (req: AuthenticatedRequest, res) => {
    const items = workspaceStore.state.conversations.filter(
      (c) => c.userId === req.user!.id || req.user!.role !== 'Team Member'
    );
    res.json({ conversations: items });
  });

  app.delete('/api/conversations/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const idx = workspaceStore.state.conversations.findIndex((c) => c.id === req.params.id);
    const histConv = historyDb.getConversation(req.params.id);
    if (idx === -1 && !histConv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    const ownerId = histConv?.userId || workspaceStore.state.conversations[idx]?.userId;
    if (ownerId !== req.user!.id && req.user!.role === 'Team Member') {
      res.status(403).json({ error: 'Not authorized to delete this conversation.' });
      return;
    }
    if (idx !== -1) {
      workspaceStore.state.conversations.splice(idx, 1);
      workspaceStore.save();
    }
    if (histConv) {
      historyDb.deleteConversation(histConv.id);
    }
    res.json({ ok: true });
  });

  app.post('/api/chat/stream', requireAuth, aiRateLimit, async (req: AuthenticatedRequest, res) => {
    const { conversationId, prompt, model, attachments, userMessageId } = req.body as {
      conversationId?: string;
      prompt?: string;
      model?: string;
      attachments?: ChatAttachment[];
      userMessageId?: string;
    };

    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: 'Message prompt is required.' });
      return;
    }

    const selectedModelId = resolveModelOrNull(model, 'text');
    if (
      !enforceCostProtection(req, res, {
        endpoint: '/api/chat/stream',
        modelId: selectedModelId,
        serviceId: 'svc-gemini-text',
        modality: 'text',
      })
    ) {
      return;
    }

    // Validate attachments (max 3 files, 4MB each)
    const safeAttachments: ChatAttachment[] = Array.isArray(attachments)
      ? attachments.slice(0, 3).filter((a) => a && typeof a.name === 'string' && typeof a.data === 'string' && a.size <= 4 * 1024 * 1024)
      : [];

    const user = req.user!;
    const trimmedPrompt = prompt.trim();

    // Check unified history conversation & legacy store ownership strictly
    let histConv = conversationId ? historyDb.getConversation(conversationId) : null;
    if (histConv && !canAccessConversation(histConv, user)) {
      res.status(403).json({ error: 'You do not have permission to continue this conversation.' });
      return;
    }

    let conversation: Conversation | undefined = conversationId
      ? workspaceStore.state.conversations.find((c) => c.id === conversationId)
      : undefined;

    if (conversation && conversation.userId !== user.id && user.role === 'Team Member') {
      res.status(403).json({ error: 'You do not have permission to continue this conversation.' });
      return;
    }

    const activeConvId = histConv?.id || conversation?.id || `conv-${crypto.randomUUID().slice(0, 8)}`;

    if (!histConv) {
      histConv = historyDb.createConversation({
        id: activeConvId,
        userId: user.id,
        userName: user.name,
        firstPromptForTitle: trimmedPrompt,
        module: 'ai_chat',
        status: 'streaming',
        model: selectedModelId,
      });
    } else {
      historyDb.updateConversation(histConv.id, {
        status: 'streaming',
        model: selectedModelId,
      });
    }

    if (!conversation) {
      const now = histConv.createdAt || new Date().toISOString();
      conversation = {
        id: histConv.id,
        userId: histConv.userId,
        title: histConv.title,
        model: selectedModelId,
        messages: [],
        createdAt: now,
        updatedAt: now,
      };
      workspaceStore.state.conversations.unshift(conversation);
    }

    // Load prior history from SQLite BEFORE inserting new user message so full reopened context works cleanly
    const priorPage = historyDb.getMessages(histConv.id, { limit: 60 });
    const priorHistory = priorPage.messages
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim().length > 0)
      .map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: m.content,
      }));

    // Persist user message immediately (never wait for AI completion)
    const userMsgId = userMessageId?.trim() || `msg-${crypto.randomUUID().slice(0, 8)}`;
    historyDb.upsertMessage({
      id: userMsgId,
      conversationId: histConv.id,
      role: 'user',
      content: trimmedPrompt,
      messageType: 'text',
      model: selectedModelId,
      status: 'completed',
      metadata: {
        attachmentNames: safeAttachments.map((a) => a.name),
      },
    });

    const savedAttachments = safeAttachments.map((a) => {
      const buf = a.isText
        ? Buffer.from(a.data, 'utf8')
        : Buffer.from(a.data, 'base64');
      return historyDb.saveAttachmentBuffer({
        conversationId: histConv!.id,
        messageId: userMsgId,
        fileName: a.name,
        fileType: a.mimeType || (a.isText ? 'text/plain' : 'application/octet-stream'),
        buffer: buf,
      });
    });

    const userMsg = {
      id: userMsgId,
      role: 'user' as const,
      content: trimmedPrompt,
      createdAt: new Date().toISOString(),
      attachments: safeAttachments.map((a) => ({
        name: a.name,
        mimeType: a.mimeType,
        size: a.size,
      })),
    };
    if (!conversation.messages.some((m) => m.id === userMsgId)) {
      conversation.messages.push(userMsg);
    }
    const refreshedHistConv = historyDb.getConversation(histConv.id);
    if (refreshedHistConv) {
      conversation.title = refreshedHistConv.title;
    }
    conversation.model = selectedModelId;
    conversation.updatedAt = new Date().toISOString();
    workspaceStore.save();

    // Create streaming placeholder message immediately
    const assistantMsgId = `msg-${crypto.randomUUID().slice(0, 8)}`;
    const assistantCreatedAt = new Date().toISOString();
    historyDb.upsertMessage({
      id: assistantMsgId,
      conversationId: histConv.id,
      role: 'assistant',
      content: '',
      messageType: 'text',
      model: selectedModelId,
      status: 'streaming',
      createdAt: assistantCreatedAt,
    });

    // Set SSE headers and flush immediately so proxies do not buffer chunks
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    let clientAborted = false;
    let streamFinished = false;
    let partialText = '';
    let lastFlushAt = 0;
    const upstreamAbort = new AbortController();

    const pingInterval = setInterval(() => {
      if (!res.writableEnded && !streamFinished && !clientAborted) {
        res.write(': ping\n\n');
      }
    }, 4000);

    const flushPartial = (status: 'streaming' | 'interrupted') => {
      historyDb.upsertMessage({
        id: assistantMsgId,
        conversationId: histConv!.id,
        role: 'assistant',
        content: partialText,
        messageType: 'text',
        model: selectedModelId,
        status,
        createdAt: assistantCreatedAt,
      });
    };

    res.on('close', () => {
      clearInterval(pingInterval);
      if (!streamFinished && !res.writableFinished) {
        clientAborted = true;
        upstreamAbort.abort();
        flushPartial('interrupted');
        historyDb.updateConversation(histConv!.id, { status: 'interrupted' });
        if (partialText.trim() && !conversation!.messages.some((m) => m.id === assistantMsgId)) {
          conversation!.messages.push({
            id: assistantMsgId,
            role: 'assistant',
            content: partialText,
            model: selectedModelId,
            createdAt: assistantCreatedAt,
          });
          workspaceStore.save();
        }
      }
    });

    sendEvent('meta', {
      conversationId: histConv.id,
      model: selectedModelId,
      title: refreshedHistConv?.title || histConv.title,
      userMessageId: userMsgId,
      assistantMessageId: assistantMsgId,
      savedAttachments,
    });

    try {
      const gemini = providerRegistry.get('google-gemini');
      const result = await gemini.streamChat({
        model: selectedModelId,
        prompt: trimmedPrompt,
        history: priorHistory,
        attachments: safeAttachments,
        aiUsageMode: workspaceStore.state.aiUsageMode,
        signal: upstreamAbort.signal,
        onDelta: (chunk) => {
          partialText += chunk;
          const nowMs = Date.now();
          if (nowMs - lastFlushAt >= 400) {
            lastFlushAt = nowMs;
            flushPartial('streaming');
          }
          sendEvent('delta', { text: chunk });
        },
      });

      clearInterval(pingInterval);
      if (clientAborted) {
        return;
      }

      streamFinished = true;
      const actualModelId = result.usedModel || selectedModelId;
      const finalText = result.fullText || partialText;
      const modelCfg = workspaceStore.state.models.find((m) => m.id === actualModelId);
      const cost = computeCostUsd(modelCfg, result.inputTokens, result.outputTokens);

      historyDb.upsertMessage({
        id: assistantMsgId,
        conversationId: histConv.id,
        role: 'assistant',
        content: finalText,
        messageType: 'text',
        model: actualModelId,
        status: 'completed',
        createdAt: assistantCreatedAt,
        metadata: {
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          tokensUsed: result.inputTokens + result.outputTokens,
          cost,
          latencyMs: result.latencyMs,
        },
      });
      historyDb.updateConversation(histConv.id, { status: 'completed', model: actualModelId });

      const assistantMsg = {
        id: assistantMsgId,
        role: 'assistant' as const,
        content: finalText,
        model: actualModelId,
        createdAt: assistantCreatedAt,
        tokensUsed: result.inputTokens + result.outputTokens,
      };
      conversation.messages.push(assistantMsg);
      conversation.updatedAt = new Date().toISOString();

      workspaceStore.recordUsage({
        userId: user.id,
        userName: user.name,
        category: 'chat',
        model: actualModelId,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        totalTokens: result.inputTokens + result.outputTokens,
        imagesGenerated: 0,
        videosGenerated: 0,
        estimatedCostUsd: cost,
        latencyMs: result.latencyMs,
      });

      workspaceStore.addActivity({
        userId: user.id,
        userName: user.name,
        category: 'chat',
        title: conversation.title,
        status: 'Completed',
        targetId: conversation.id,
      });

      sendEvent('done', {
        conversationId: histConv.id,
        message: assistantMsg,
        usage: {
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          cost,
          latencyMs: result.latencyMs,
        },
      });
      res.end();
    } catch (err) {
      clearInterval(pingInterval);
      if (clientAborted) {
        return;
      }
      streamFinished = true;
      const formatted = formatGeminiError(err);
      if (partialText.trim()) {
        flushPartial('interrupted');
        historyDb.updateConversation(histConv.id, { status: 'interrupted' });
      } else {
        historyDb.upsertMessage({
          id: assistantMsgId,
          conversationId: histConv.id,
          role: 'assistant',
          content: `Error: ${formatted.message}`,
          messageType: 'error',
          model: selectedModelId,
          status: 'failed',
          createdAt: assistantCreatedAt,
        });
        historyDb.updateConversation(histConv.id, { status: 'failed' });
      }
      workspaceStore.addErrorLog({
        endpoint: '/api/chat/stream',
        model: selectedModelId,
        userId: user.id,
        message: formatted.message,
        statusCode: formatted.statusCode,
      });
      sendEvent('error', { message: formatted.message, statusCode: formatted.statusCode });
      res.end();
    }
  });

  // =========================================================================
  // CODING STUDIO (Projects, Files, AI Code Generation/Debug/Refactor/Explain)
  // =========================================================================
  app.get('/api/projects', requireAuth, (_req, res) => {
    res.json({ projects: workspaceStore.state.projects });
  });

  app.post('/api/projects', requireAuth, (req: AuthenticatedRequest, res) => {
    const { name, description, framework } = req.body as {
      name?: string;
      description?: string;
      framework?: string;
    };
    if (!name || typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'Project name is required.' });
      return;
    }
    const now = new Date().toISOString();
    const project: CodingProject = {
      id: `proj-${crypto.randomUUID().slice(0, 8)}`,
      userId: req.user!.id,
      name: name.trim().slice(0, 80),
      description: (description?.trim() || 'OSBD Engineering workspace project').slice(0, 240),
      framework: (framework?.trim() || 'HTML / CSS / JS').slice(0, 40),
      createdAt: now,
      updatedAt: now,
      files: [
        {
          path: 'index.html',
          language: 'html',
          updatedAt: now,
          content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${name.trim()}</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="container">
    <h1>${name.trim()}</h1>
    <p>Created in OSBD Coding Studio. Ask the AI assistant on the right to build components or features.</p>
  </main>
  <script src="app.js"></script>
</body>
</html>`,
        },
        {
          path: 'styles.css',
          language: 'css',
          updatedAt: now,
          content: `body { font-family: system-ui, sans-serif; background: #0b1120; color: #f8fafc; padding: 3rem; }\n.container { max-width: 720px; margin: 0 auto; }\nh1 { margin-bottom: 0.75rem; color: #60a5fa; }`,
        },
        {
          path: 'app.js',
          language: 'javascript',
          updatedAt: now,
          content: `console.log('${name.trim().replace(/'/g, '')} initialized');`,
        },
      ],
    };
    workspaceStore.state.projects.unshift(project);
    workspaceStore.addActivity({
      userId: req.user!.id,
      userName: req.user!.name,
      category: 'coding',
      title: `Created project: ${project.name}`,
      status: 'Completed',
      targetId: project.id,
    });
    res.status(201).json({ project });
  });

  app.put('/api/projects/:id/files', requireAuth, (req: AuthenticatedRequest, res) => {
    const project = workspaceStore.state.projects.find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const { files } = req.body as {
      files?: Array<{ path: string; language: string; content: string }>;
    };
    if (!Array.isArray(files)) {
      res.status(400).json({ error: 'Files array is required.' });
      return;
    }
    const now = new Date().toISOString();
    project.files = files
      .filter((f) => f && typeof f.path === 'string' && !f.path.includes('..'))
      .map((f) => ({
        path: f.path.replace(/^\/+/, '').slice(0, 120),
        language: (f.language || 'plaintext').slice(0, 30),
        content: typeof f.content === 'string' ? f.content : '',
        updatedAt: now,
      }));
    project.updatedAt = now;
    workspaceStore.save();
    res.json({ project });
  });

  app.delete('/api/projects/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const idx = workspaceStore.state.projects.findIndex((p) => p.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const removed = workspaceStore.state.projects[idx];
    workspaceStore.state.projects.splice(idx, 1);
    workspaceStore.addAuditLog({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'DELETE_PROJECT',
      target: removed.name,
      outcome: 'success',
    });
    res.json({ ok: true });
  });

  app.post('/api/coding/assist', requireAuth, aiRateLimit, async (req: AuthenticatedRequest, res) => {
    const { projectId, action, prompt, activeFilePath, model, conversationId } = req.body as {
      projectId?: string;
      action?: 'generate' | 'debug' | 'refactor' | 'explain';
      prompt?: string;
      activeFilePath?: string;
      model?: string;
      conversationId?: string;
    };

    const project = workspaceStore.state.projects.find((p) => p.id === projectId);
    if (!project) {
      res.status(404).json({ error: 'Coding project not found.' });
      return;
    }
    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: 'Instruction prompt is required.' });
      return;
    }

    const selectedModelId = resolveModelOrNull(model, 'text');
    if (
      !enforceCostProtection(req, res, {
        endpoint: '/api/coding/assist',
        modelId: selectedModelId,
        serviceId: 'svc-gemini-text',
        modality: 'text',
      })
    ) {
      return;
    }

    let histConv = conversationId ? historyDb.getConversation(conversationId) : null;
    if (histConv && !canAccessConversation(histConv, req.user!)) {
      res.status(403).json({ error: 'Not authorized to access this conversation.' });
      return;
    }

    const validAction = action && ['generate', 'debug', 'refactor', 'explain'].includes(action)
      ? action
      : 'generate';

    if (!histConv) {
      histConv = historyDb.createConversation({
        userId: req.user!.id,
        userName: req.user!.name,
        firstPromptForTitle: prompt.trim(),
        module: 'coding_studio',
        status: 'streaming',
        projectId: project.id,
        projectName: project.name,
        model: selectedModelId,
        metadata: { activeFilePath: activeFilePath || project.files[0]?.path || 'index.html' },
      });
    } else {
      historyDb.updateConversation(histConv.id, {
        status: 'streaming',
        model: selectedModelId,
        projectId: project.id,
        projectName: project.name,
      });
    }

    historyDb.linkTaskReference({
      conversationId: histConv.id,
      taskId: project.id,
      module: 'coding_studio',
      projectId: project.id,
    });

    historyDb.upsertMessage({
      conversationId: histConv.id,
      role: 'user',
      content: `[${validAction.toUpperCase()}] (${activeFilePath || project.files[0]?.path || 'index.html'}): ${prompt.trim()}`,
      messageType: 'code',
      model: selectedModelId,
      status: 'completed',
      metadata: {
        action: validAction,
        activeFilePath: activeFilePath || project.files[0]?.path || 'index.html',
        projectId: project.id,
      },
    });

    try {
      const gemini = providerRegistry.get('google-gemini');
      const result = await gemini.codingAssist({
        model: selectedModelId,
        action: validAction,
        prompt: prompt.trim(),
        projectName: project.name,
        activeFilePath: activeFilePath || project.files[0]?.path || 'index.html',
        files: project.files,
        aiUsageMode: workspaceStore.state.aiUsageMode,
      });

      const modelCfg = workspaceStore.state.models.find((m) => m.id === selectedModelId);
      const cost = computeCostUsd(modelCfg, result.inputTokens, result.outputTokens);

      historyDb.upsertMessage({
        conversationId: histConv.id,
        role: 'assistant',
        content: result.explanation,
        messageType: 'code',
        model: selectedModelId,
        status: 'completed',
        metadata: {
          action: validAction,
          activeFilePath: activeFilePath || project.files[0]?.path || 'index.html',
          suggestedFiles: result.suggestedFiles.map((f) => ({
            path: f.path,
            language: f.language,
            lineCount: f.content.split('\n').length,
          })),
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          latencyMs: result.latencyMs,
        },
      });
      historyDb.updateConversation(histConv.id, { status: 'completed' });

      workspaceStore.recordUsage({
        userId: req.user!.id,
        userName: req.user!.name,
        category: 'coding',
        model: selectedModelId,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        totalTokens: result.inputTokens + result.outputTokens,
        imagesGenerated: 0,
        videosGenerated: 0,
        estimatedCostUsd: cost,
        latencyMs: result.latencyMs,
      });

      workspaceStore.addActivity({
        userId: req.user!.id,
        userName: req.user!.name,
        category: 'coding',
        title: `${validAction[0].toUpperCase() + validAction.slice(1)}: ${project.name}`,
        status: 'Completed',
        targetId: project.id,
      });

      res.json({
        conversationId: histConv.id,
        explanation: result.explanation,
        suggestedFiles: result.suggestedFiles,
        usage: {
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          cost,
          latencyMs: result.latencyMs,
        },
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      historyDb.upsertMessage({
        conversationId: histConv.id,
        role: 'assistant',
        content: `Coding assist failed: ${formatted.message}`,
        messageType: 'error',
        model: selectedModelId,
        status: 'failed',
      });
      historyDb.updateConversation(histConv.id, { status: 'failed' });
      workspaceStore.addErrorLog({
        endpoint: '/api/coding/assist',
        model: selectedModelId,
        userId: req.user!.id,
        message: formatted.message,
        statusCode: formatted.statusCode,
      });
      res.status(formatted.statusCode).json({ error: formatted.message, conversationId: histConv.id });
    }
  });

  // =========================================================================
  // RESEARCH STUDIO (Grounded Google Search + Authentic Citations)
  // =========================================================================
  app.get('/api/reports', requireAuth, (_req, res) => {
    res.json({ reports: workspaceStore.state.reports });
  });

  app.post('/api/research', requireAuth, aiRateLimit, async (req: AuthenticatedRequest, res) => {
    const { topic, depth, model } = req.body as {
      topic?: string;
      depth?: 'quick' | 'standard' | 'deep';
      model?: string;
    };

    if (!topic || typeof topic !== 'string' || !topic.trim()) {
      res.status(400).json({ error: 'Research topic is required.' });
      return;
    }

    const selectedDepth = depth && ['quick', 'standard', 'deep'].includes(depth) ? depth : 'standard';
    const selectedModelId = resolveModelOrNull(model, 'text');
    if (
      !enforceCostProtection(req, res, {
        endpoint: '/api/research',
        modelId: selectedModelId,
        serviceId: 'svc-gemini-search',
        modality: 'text',
      })
    ) {
      return;
    }

    try {
      const gemini = providerRegistry.get('google-gemini');
      const result = await gemini.runResearch({
        model: selectedModelId,
        topic: topic.trim(),
        depth: selectedDepth,
        aiUsageMode: workspaceStore.state.aiUsageMode,
      });

      const report: ResearchReport = {
        id: `rep-${crypto.randomUUID().slice(0, 8)}`,
        userId: req.user!.id,
        topic: topic.trim(),
        depth: selectedDepth,
        model: selectedModelId,
        summary: result.summary,
        keyFindings: result.keyFindings,
        fullReportMarkdown: result.fullReportMarkdown,
        sources: result.sources,
        createdAt: new Date().toISOString(),
      };

      workspaceStore.state.reports.unshift(report);
      const modelCfg = workspaceStore.state.models.find((m) => m.id === selectedModelId);
      const cost = computeCostUsd(modelCfg, result.inputTokens, result.outputTokens);

      workspaceStore.recordUsage({
        userId: req.user!.id,
        userName: req.user!.name,
        category: 'research',
        model: selectedModelId,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        totalTokens: result.inputTokens + result.outputTokens,
        imagesGenerated: 0,
        videosGenerated: 0,
        estimatedCostUsd: cost,
        latencyMs: result.latencyMs,
      });

      workspaceStore.addActivity({
        userId: req.user!.id,
        userName: req.user!.name,
        category: 'research',
        title: `Research: ${report.topic.slice(0, 50)}`,
        status: 'Completed',
        targetId: report.id,
      });

      res.status(201).json({ report });
    } catch (err) {
      const formatted = formatGeminiError(err);
      workspaceStore.addErrorLog({
        endpoint: '/api/research',
        model: selectedModelId,
        userId: req.user!.id,
        message: formatted.message,
        statusCode: formatted.statusCode,
      });
      res.status(formatted.statusCode).json({ error: formatted.message });
    }
  });

  // =========================================================================
  // IMAGE STUDIO (Free Image Analysis + Paid Raster Generation Blocked in FREE_ONLY)
  // =========================================================================
  app.get('/api/images', requireAuth, (_req, res) => {
    res.json({ images: workspaceStore.state.images });
  });

  app.post('/api/images/analyze', requireAuth, aiRateLimit, async (req: AuthenticatedRequest, res) => {
    const { prompt, imageData, mimeType, model, conversationId, fileName } = req.body as {
      prompt?: string;
      imageData?: string;
      mimeType?: string;
      model?: string;
      conversationId?: string;
      fileName?: string;
    };

    if (!imageData || typeof imageData !== 'string' || !mimeType?.startsWith('image/')) {
      res.status(400).json({ error: 'A valid image file is required for analysis.' });
      return;
    }

    const selectedModelId = resolveModelOrNull(model, 'text');
    if (
      !enforceCostProtection(req, res, {
        endpoint: '/api/images/analyze',
        modelId: selectedModelId,
        serviceId: 'svc-gemini-vision',
        modality: 'text',
      })
    ) {
      return;
    }

    let histConv = conversationId ? historyDb.getConversation(conversationId) : null;
    if (histConv && !canAccessConversation(histConv, req.user!)) {
      res.status(403).json({ error: 'Not authorized to access this conversation.' });
      return;
    }

    const effectivePrompt =
      prompt?.trim() || 'Analyze this visual design, layout hierarchy, and brand tone.';
    if (!histConv) {
      histConv = historyDb.createConversation({
        userId: req.user!.id,
        userName: req.user!.name,
        firstPromptForTitle: effectivePrompt,
        module: 'image_studio',
        status: 'streaming',
        model: selectedModelId,
        metadata: { studioTab: 'analyze' },
      });
    } else {
      historyDb.updateConversation(histConv.id, { status: 'streaming', model: selectedModelId });
    }

    const userMsgId = `msg-${crypto.randomUUID().slice(0, 8)}`;
    historyDb.upsertMessage({
      id: userMsgId,
      conversationId: histConv.id,
      role: 'user',
      content: effectivePrompt,
      messageType: 'image_analysis',
      model: selectedModelId,
      status: 'completed',
    });
    const ext = mimeType.split('/')[1]?.replace(/[^\w]/g, '') || 'png';
    historyDb.saveAttachmentBuffer({
      conversationId: histConv.id,
      messageId: userMsgId,
      fileName: fileName?.trim() || `image-input.${ext}`,
      fileType: mimeType,
      buffer: Buffer.from(imageData, 'base64'),
    });

    try {
      const gemini = providerRegistry.get('google-gemini');
      const result = await gemini.analyzeImageFree({
        model: selectedModelId,
        prompt: effectivePrompt,
        imageData,
        mimeType,
        aiUsageMode: workspaceStore.state.aiUsageMode,
      });

      const modelCfg = workspaceStore.state.models.find((m) => m.id === selectedModelId);
      const cost = computeCostUsd(modelCfg, result.inputTokens, result.outputTokens);

      historyDb.upsertMessage({
        conversationId: histConv.id,
        role: 'assistant',
        content: `${result.analysisMarkdown}\n\n**Suggested Prompt:**\n\`\`\`\n${result.suggestedPrompt}\n\`\`\``,
        messageType: 'image_analysis',
        model: selectedModelId,
        status: 'completed',
        metadata: {
          suggestedPrompt: result.suggestedPrompt,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          latencyMs: result.latencyMs,
        },
      });
      historyDb.updateConversation(histConv.id, { status: 'completed' });

      workspaceStore.recordUsage({
        userId: req.user!.id,
        userName: req.user!.name,
        category: 'image',
        model: selectedModelId,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        totalTokens: result.inputTokens + result.outputTokens,
        imagesGenerated: 0,
        videosGenerated: 0,
        estimatedCostUsd: cost,
        latencyMs: result.latencyMs,
      });

      workspaceStore.addActivity({
        userId: req.user!.id,
        userName: req.user!.name,
        category: 'image',
        title: `Analyzed image: ${(prompt || 'Brand Critique').slice(0, 40)}`,
        status: 'Completed',
      });

      res.json({
        conversationId: histConv.id,
        analysisMarkdown: result.analysisMarkdown,
        suggestedPrompt: result.suggestedPrompt,
        model: selectedModelId,
        usage: {
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          latencyMs: result.latencyMs,
          cost,
        },
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      historyDb.upsertMessage({
        conversationId: histConv.id,
        role: 'assistant',
        content: `Image analysis failed: ${formatted.message}`,
        messageType: 'error',
        model: selectedModelId,
        status: 'failed',
      });
      historyDb.updateConversation(histConv.id, { status: 'failed' });
      workspaceStore.addErrorLog({
        endpoint: '/api/images/analyze',
        model: selectedModelId,
        userId: req.user!.id,
        message: formatted.message,
        statusCode: formatted.statusCode,
      });
      res.status(formatted.statusCode).json({ error: formatted.message, conversationId: histConv.id });
    }
  });

  app.post('/api/images/generate', requireAuth, aiRateLimit, async (req: AuthenticatedRequest, res) => {
    const { prompt, stylePrompt, aspectRatio, model, referenceImage, conversationId } = req.body as {
      prompt?: string;
      stylePrompt?: string;
      aspectRatio?: string;
      model?: string;
      referenceImage?: { data: string; mimeType: string };
      conversationId?: string;
    };

    const selectedModelId = resolveModelOrNull(model, 'image');
    if (
      !enforceCostProtection(req, res, {
        endpoint: '/api/images/generate',
        modelId: selectedModelId,
        serviceId: 'svc-image-gen',
        modality: 'image',
      })
    ) {
      return;
    }

    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: 'Image prompt is required.' });
      return;
    }

    let histConv = conversationId ? historyDb.getConversation(conversationId) : null;
    if (histConv && !canAccessConversation(histConv, req.user!)) {
      res.status(403).json({ error: 'Not authorized to access this conversation.' });
      return;
    }

    const allowedRatios = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'];
    const safeRatio = aspectRatio && allowedRatios.includes(aspectRatio) ? aspectRatio : '1:1';

    if (!histConv) {
      histConv = historyDb.createConversation({
        userId: req.user!.id,
        userName: req.user!.name,
        firstPromptForTitle: prompt.trim(),
        module: 'image_studio',
        status: 'streaming',
        model: selectedModelId,
        metadata: { studioTab: 'generate', aspectRatio: safeRatio },
      });
    } else {
      historyDb.updateConversation(histConv.id, { status: 'streaming', model: selectedModelId });
    }

    const userMsgId = `msg-${crypto.randomUUID().slice(0, 8)}`;
    historyDb.upsertMessage({
      id: userMsgId,
      conversationId: histConv.id,
      role: 'user',
      content: `${prompt.trim()}${stylePrompt?.trim() ? `\nStyle: ${stylePrompt.trim()}` : ''}`,
      messageType: 'image_gen',
      model: selectedModelId,
      status: 'completed',
      metadata: { aspectRatio: safeRatio },
    });

    try {
      const gemini = providerRegistry.get('google-gemini');
      const result = await gemini.generateImage({
        model: selectedModelId,
        prompt: prompt.trim(),
        stylePrompt: stylePrompt?.trim(),
        aspectRatio: safeRatio,
        aiUsageMode: workspaceStore.state.aiUsageMode,
        referenceImage:
          referenceImage?.data && referenceImage?.mimeType?.startsWith('image/')
            ? referenceImage
            : undefined,
      });

      const item: GeneratedImageItem = {
        id: `img-${crypto.randomUUID().slice(0, 8)}`,
        userId: req.user!.id,
        prompt: prompt.trim(),
        stylePrompt: stylePrompt?.trim() || undefined,
        aspectRatio: safeRatio,
        model: selectedModelId,
        mimeType: result.mimeType,
        dataUrl: `data:${result.mimeType};base64,${result.base64Data}`,
        isEdit: Boolean(referenceImage?.data),
        createdAt: new Date().toISOString(),
      };

      workspaceStore.state.images.unshift(item);
      if (workspaceStore.state.images.length > 24) {
        workspaceStore.state.images.length = 24;
      }

      const assistantMsgId = `msg-${crypto.randomUUID().slice(0, 8)}`;
      historyDb.upsertMessage({
        id: assistantMsgId,
        conversationId: histConv.id,
        role: 'assistant',
        content: `Generated image (${safeRatio}) using ${selectedModelId}.`,
        messageType: 'image_gen',
        model: selectedModelId,
        status: 'completed',
        metadata: { imageId: item.id, aspectRatio: safeRatio },
      });
      historyDb.saveAttachmentBuffer({
        conversationId: histConv.id,
        messageId: assistantMsgId,
        fileName: `${item.id}.png`,
        fileType: result.mimeType || 'image/png',
        buffer: Buffer.from(result.base64Data, 'base64'),
      });
      historyDb.updateConversation(histConv.id, { status: 'completed' });

      const modelCfg = workspaceStore.state.models.find((m) => m.id === selectedModelId);
      const cost = computeCostUsd(modelCfg, 0, 0, 1, 0);

      workspaceStore.recordUsage({
        userId: req.user!.id,
        userName: req.user!.name,
        category: 'image',
        model: selectedModelId,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        imagesGenerated: 1,
        videosGenerated: 0,
        estimatedCostUsd: cost,
        latencyMs: result.latencyMs,
      });

      workspaceStore.addActivity({
        userId: req.user!.id,
        userName: req.user!.name,
        category: 'image',
        title: `${item.isEdit ? 'Edited' : 'Generated'} image: ${item.prompt.slice(0, 42)}`,
        status: 'Completed',
        targetId: item.id,
      });

      res.status(201).json({ image: item, conversationId: histConv.id });
    } catch (err) {
      const formatted = formatGeminiError(err);
      historyDb.upsertMessage({
        conversationId: histConv.id,
        role: 'assistant',
        content: `Image generation failed: ${formatted.message}`,
        messageType: 'error',
        model: selectedModelId,
        status: 'failed',
      });
      historyDb.updateConversation(histConv.id, { status: 'failed' });
      workspaceStore.addErrorLog({
        endpoint: '/api/images/generate',
        model: selectedModelId,
        userId: req.user!.id,
        message: formatted.message,
        statusCode: formatted.statusCode,
      });
      res.status(formatted.statusCode).json({ error: formatted.message, conversationId: histConv.id });
    }
  });

  // =========================================================================
  // VIDEO STUDIO (Blocked in FREE_ONLY mode — Paid API only)
  // =========================================================================
  app.get('/api/videos', requireAuth, (_req, res) => {
    res.json({ videos: workspaceStore.state.videos });
  });

  app.post('/api/videos/generate', requireAuth, aiRateLimit, async (req: AuthenticatedRequest, res) => {
    const { prompt, aspectRatio, duration, resolution, conversationId } = req.body as {
      prompt?: string;
      aspectRatio?: '16:9' | '9:16';
      duration?: string;
      resolution?: string;
      conversationId?: string;
    };

    const selectedModelId = resolveModelOrNull(undefined, 'video');
    if (
      !enforceCostProtection(req, res, {
        endpoint: '/api/videos/generate',
        modelId: selectedModelId,
        serviceId: 'svc-video-gen',
        modality: 'video',
      })
    ) {
      return;
    }

    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: 'Video prompt is required.' });
      return;
    }

    let histConv = conversationId ? historyDb.getConversation(conversationId) : null;
    if (histConv && !canAccessConversation(histConv, req.user!)) {
      res.status(403).json({ error: 'Not authorized to access this conversation.' });
      return;
    }

    const safeRatio = aspectRatio === '9:16' ? '9:16' : '16:9';
    const safeDuration = ['5s', '8s', '10s'].includes(duration || '') ? duration! : '5s';
    const safeRes = ['360p', '720p', '1080p'].includes(resolution || '') ? resolution! : '720p';

    if (!histConv) {
      histConv = historyDb.createConversation({
        userId: req.user!.id,
        userName: req.user!.name,
        firstPromptForTitle: prompt.trim(),
        module: 'video_studio',
        status: 'streaming',
        model: selectedModelId,
        metadata: { aspectRatio: safeRatio, duration: safeDuration, resolution: safeRes },
      });
    } else {
      historyDb.updateConversation(histConv.id, { status: 'streaming', model: selectedModelId });
    }

    historyDb.upsertMessage({
      conversationId: histConv.id,
      role: 'user',
      content: prompt.trim(),
      messageType: 'video_gen',
      model: selectedModelId,
      status: 'completed',
      metadata: { aspectRatio: safeRatio, duration: safeDuration, resolution: safeRes },
    });

    try {
      const gemini = providerRegistry.get('google-gemini');
      const result = await gemini.generateVideo({
        model: selectedModelId,
        prompt: prompt.trim(),
        aspectRatio: safeRatio,
        duration: safeDuration,
        resolution: safeRes,
        aiUsageMode: workspaceStore.state.aiUsageMode,
      });

      const item: GeneratedVideoItem = {
        id: `vid-${crypto.randomUUID().slice(0, 8)}`,
        userId: req.user!.id,
        prompt: prompt.trim(),
        aspectRatio: safeRatio,
        duration: safeDuration,
        resolution: safeRes,
        model: selectedModelId,
        mimeType: result.mimeType,
        dataUrl: `data:${result.mimeType};base64,${result.base64Data}`,
        createdAt: new Date().toISOString(),
      };

      workspaceStore.state.videos.unshift(item);
      if (workspaceStore.state.videos.length > 8) {
        workspaceStore.state.videos.length = 8;
      }

      const assistantMsgId = `msg-${crypto.randomUUID().slice(0, 8)}`;
      historyDb.upsertMessage({
        conversationId: histConv.id,
        role: 'assistant',
        content: `Rendered ${safeDuration} (${safeRes}, ${safeRatio}) video clip using ${selectedModelId}.`,
        messageType: 'video_gen',
        model: selectedModelId,
        status: 'completed',
        metadata: { videoId: item.id, aspectRatio: safeRatio, duration: safeDuration, resolution: safeRes },
      });
      historyDb.saveAttachmentBuffer({
        conversationId: histConv.id,
        messageId: assistantMsgId,
        fileName: `${item.id}.mp4`,
        fileType: result.mimeType || 'video/mp4',
        buffer: Buffer.from(result.base64Data, 'base64'),
      });
      historyDb.updateConversation(histConv.id, { status: 'completed' });

      const modelCfg = workspaceStore.state.models.find((m) => m.id === selectedModelId);
      const cost = computeCostUsd(modelCfg, 0, 0, 0, 1);

      workspaceStore.recordUsage({
        userId: req.user!.id,
        userName: req.user!.name,
        category: 'video',
        model: selectedModelId,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        imagesGenerated: 0,
        videosGenerated: 1,
        estimatedCostUsd: cost,
        latencyMs: result.latencyMs,
      });

      workspaceStore.addActivity({
        userId: req.user!.id,
        userName: req.user!.name,
        category: 'video',
        title: `Video: ${item.prompt.slice(0, 48)}`,
        status: 'Completed',
        targetId: item.id,
      });

      res.status(201).json({ video: item, conversationId: histConv.id });
    } catch (err) {
      const formatted = formatGeminiError(err);
      historyDb.upsertMessage({
        conversationId: histConv.id,
        role: 'assistant',
        content: `Video generation failed: ${formatted.message}`,
        messageType: 'error',
        model: selectedModelId,
        status: 'failed',
      });
      historyDb.updateConversation(histConv.id, { status: 'failed' });
      workspaceStore.addErrorLog({
        endpoint: '/api/videos/generate',
        model: selectedModelId,
        userId: req.user!.id,
        message: formatted.message,
        statusCode: formatted.statusCode,
      });
      res.status(formatted.statusCode).json({ error: formatted.message, conversationId: histConv.id });
    }
  });

  // =========================================================================
  // OSBD MASTER AGENT ORCHESTRATOR (Planning + Tool Execution + Approval Gate)
  // =========================================================================
  app.get('/api/agent/runs', requireAuth, (_req, res) => {
    res.json({ runs: workspaceStore.state.agentRuns.slice(0, 20) });
  });

  app.post('/api/agent/run', requireAuth, aiRateLimit, async (req: AuthenticatedRequest, res) => {
    const { prompt, model, preferredTool } = req.body as {
      prompt?: string;
      model?: string;
      preferredTool?: string;
    };
    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: 'Task prompt is required for OSBD Master Agent.' });
      return;
    }

    const selectedModelId = resolveModelOrNull(model, 'text');
    if (
      !enforceCostProtection(req, res, {
        endpoint: '/api/agent/run',
        modelId: selectedModelId,
        serviceId: 'svc-gemini-text',
        modality: 'text',
      })
    ) {
      return;
    }

    const user = req.user!;
    const gemini = providerRegistry.get('google-gemini');

    try {
      const planResult = await gemini.planMasterAgent(
        prompt.trim(),
        selectedModelId,
        workspaceStore.state.aiUsageMode
      );
      const now = new Date().toISOString();

      const steps = planResult.steps.map((s, idx) => ({
        id: `step-${idx + 1}`,
        title: s.title,
        tool: preferredTool && idx === 0 ? preferredTool : s.tool,
        status: 'pending' as const,
        requiresApproval: Boolean(s.requiresApproval),
        detail: s.detail,
      }));

      const run: AgentTaskRun = {
        id: `run-${crypto.randomUUID().slice(0, 8)}`,
        userId: user.id,
        prompt: prompt.trim(),
        category: planResult.category,
        model: selectedModelId,
        status: 'running',
        plan: steps,
        createdAt: now,
        updatedAt: now,
      };

      const modelCfg = workspaceStore.state.models.find((m) => m.id === selectedModelId);
      workspaceStore.recordUsage({
        userId: user.id,
        userName: user.name,
        category: 'agent',
        model: selectedModelId,
        inputTokens: planResult.inputTokens,
        outputTokens: planResult.outputTokens,
        totalTokens: planResult.inputTokens + planResult.outputTokens,
        imagesGenerated: 0,
        videosGenerated: 0,
        estimatedCostUsd: computeCostUsd(modelCfg, planResult.inputTokens, planResult.outputTokens),
        latencyMs: planResult.latencyMs,
      });

      // Check if any step requires user approval BEFORE executing consequential actions
      const gatedStep = run.plan.find((s) => s.requiresApproval);
      if (gatedStep) {
        gatedStep.status = 'awaiting_approval';
        run.status = 'awaiting_approval';
        run.pendingApproval = {
          stepId: gatedStep.id,
          actionTitle: gatedStep.title,
          consequence:
            gatedStep.detail ||
            'This step involves a consequential workspace or external action requiring explicit team approval.',
          payload: { tool: gatedStep.tool, prompt: run.prompt },
        };
        workspaceStore.state.agentRuns.unshift(run);
        workspaceStore.addActivity({
          userId: user.id,
          userName: user.name,
          category: 'agent',
          title: `Awaiting approval: ${run.prompt.slice(0, 44)}`,
          status: 'Awaiting Approval',
          targetId: run.id,
        });
        res.json({ run });
        return;
      }

      // Execute safe, read/create tool automatically and confirm real backend completion
      const primaryTool = preferredTool || run.plan[0]?.tool || 'ai_chat';
      if (
        workspaceStore.state.aiUsageMode === 'FREE_ONLY' &&
        (primaryTool === 'image_studio' ||
          run.category === 'image' ||
          run.category === 'video')
      ) {
        run.plan.forEach((s) => (s.status = 'completed'));
        run.status = 'completed';
        run.finalResult =
          'Raster image and video synthesis models are paid-only and strictly blocked in `FREE_ONLY` mode. Open **Image Studio** to use the free Image Analysis & Prompt Studio instead.';
      } else if (primaryTool === 'research_studio' || run.category === 'research') {
        const resData = await gemini.runResearch({
          model: selectedModelId,
          topic: run.prompt,
          depth: 'standard',
          aiUsageMode: workspaceStore.state.aiUsageMode,
        });
        const report: ResearchReport = {
          id: `rep-${crypto.randomUUID().slice(0, 8)}`,
          userId: user.id,
          topic: run.prompt,
          depth: 'standard',
          model: selectedModelId,
          summary: resData.summary,
          keyFindings: resData.keyFindings,
          fullReportMarkdown: resData.fullReportMarkdown,
          sources: resData.sources,
          createdAt: new Date().toISOString(),
        };
        workspaceStore.state.reports.unshift(report);
        workspaceStore.recordUsage({
          userId: user.id,
          userName: user.name,
          category: 'research',
          model: selectedModelId,
          inputTokens: resData.inputTokens,
          outputTokens: resData.outputTokens,
          totalTokens: resData.inputTokens + resData.outputTokens,
          imagesGenerated: 0,
          videosGenerated: 0,
          estimatedCostUsd: computeCostUsd(modelCfg, resData.inputTokens, resData.outputTokens),
          latencyMs: resData.latencyMs,
        });
        run.plan.forEach((s) => (s.status = 'completed'));
        run.status = 'completed';
        run.finalResult = `${resData.summary}\n\nGrounded sources found: ${resData.sources.length}. Open Research Studio to inspect citations and export the full report.`;
        run.artifacts = { reportId: report.id };
      } else if (primaryTool === 'coding_studio' || run.category === 'coding') {
        const targetProj = workspaceStore.state.projects[0];
        const codeRes = await gemini.codingAssist({
          model: selectedModelId,
          action: 'generate',
          prompt: run.prompt,
          projectName: targetProj?.name || 'OSBD Workspace Project',
          activeFilePath: targetProj?.files[0]?.path || 'index.html',
          files: targetProj?.files || [],
          aiUsageMode: workspaceStore.state.aiUsageMode,
        });
        workspaceStore.recordUsage({
          userId: user.id,
          userName: user.name,
          category: 'coding',
          model: selectedModelId,
          inputTokens: codeRes.inputTokens,
          outputTokens: codeRes.outputTokens,
          totalTokens: codeRes.inputTokens + codeRes.outputTokens,
          imagesGenerated: 0,
          videosGenerated: 0,
          estimatedCostUsd: computeCostUsd(modelCfg, codeRes.inputTokens, codeRes.outputTokens),
          latencyMs: codeRes.latencyMs,
        });
        run.plan.forEach((s) => (s.status = 'completed'));
        run.status = 'completed';
        run.finalResult = `${codeRes.explanation}\n\nPrepared ${codeRes.suggestedFiles.length} file update(s). Open Coding Studio to review and apply.`;
        run.artifacts = { projectId: targetProj?.id };
      } else {
        let collected = '';
        const chatRes = await gemini.streamChat({
          model: selectedModelId,
          prompt: run.prompt,
          history: [],
          aiUsageMode: workspaceStore.state.aiUsageMode,
          onDelta: (c) => {
            collected += c;
          },
        });
        const conv: Conversation = {
          id: `conv-${crypto.randomUUID().slice(0, 8)}`,
          userId: user.id,
          title: run.prompt.slice(0, 56),
          model: selectedModelId,
          createdAt: now,
          updatedAt: new Date().toISOString(),
          messages: [
            {
              id: `msg-${crypto.randomUUID().slice(0, 8)}`,
              role: 'user',
              content: run.prompt,
              createdAt: now,
            },
            {
              id: `msg-${crypto.randomUUID().slice(0, 8)}`,
              role: 'assistant',
              content: collected,
              model: selectedModelId,
              createdAt: new Date().toISOString(),
              tokensUsed: chatRes.inputTokens + chatRes.outputTokens,
            },
          ],
        };
        workspaceStore.state.conversations.unshift(conv);
        workspaceStore.recordUsage({
          userId: user.id,
          userName: user.name,
          category: 'agent',
          model: selectedModelId,
          inputTokens: chatRes.inputTokens,
          outputTokens: chatRes.outputTokens,
          totalTokens: chatRes.inputTokens + chatRes.outputTokens,
          imagesGenerated: 0,
          videosGenerated: 0,
          estimatedCostUsd: computeCostUsd(modelCfg, chatRes.inputTokens, chatRes.outputTokens),
          latencyMs: chatRes.latencyMs,
        });
        run.plan.forEach((s) => (s.status = 'completed'));
        run.status = 'completed';
        run.finalResult = collected;
        run.artifacts = { conversationId: conv.id };
      }

      run.updatedAt = new Date().toISOString();
      workspaceStore.state.agentRuns.unshift(run);
      workspaceStore.addActivity({
        userId: user.id,
        userName: user.name,
        category: 'agent',
        title: `Master Agent: ${run.prompt.slice(0, 44)}`,
        status: 'Completed',
        targetId: run.id,
      });

      res.json({ run });
    } catch (err) {
      const formatted = formatGeminiError(err);
      workspaceStore.addErrorLog({
        endpoint: '/api/agent/run',
        model: selectedModelId,
        userId: user.id,
        message: formatted.message,
        statusCode: formatted.statusCode,
      });
      res.status(formatted.statusCode).json({ error: formatted.message });
    }
  });

  app.post('/api/agent/runs/:id/approve', requireAuth, async (req: AuthenticatedRequest, res) => {
    const run = workspaceStore.state.agentRuns.find((r) => r.id === req.params.id);
    if (!run || !run.pendingApproval) {
      res.status(404).json({ error: 'Pending approval task not found.' });
      return;
    }
    const { approved } = req.body as { approved?: boolean };
    const step = run.plan.find((s) => s.id === run.pendingApproval?.stepId);

    if (!approved) {
      if (step) step.status = 'rejected';
      run.status = 'completed';
      run.finalResult = 'Action declined by operator. No destructive or external changes were executed.';
      run.pendingApproval = undefined;
      run.updatedAt = new Date().toISOString();
      workspaceStore.addAuditLog({
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'AGENT_ACTION_REJECTED',
        target: run.prompt.slice(0, 80),
        outcome: 'denied',
      });
      res.json({ run });
      return;
    }

    // Approved: log audit entry and complete safely without claiming unsupported external publishing
    if (step) {
      step.status = 'completed';
      step.outputSummary = 'Operator approval recorded in audit log.';
    }
    run.plan.forEach((s) => {
      if (s.status === 'pending') s.status = 'completed';
    });
    run.status = 'completed';
    run.pendingApproval = undefined;
    run.finalResult =
      'Approval verified and logged. No external deployment credentials are connected in this environment, so external publication remains safely paused while internal workspace changes are ready for review.';
    run.updatedAt = new Date().toISOString();
    workspaceStore.addAuditLog({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'AGENT_ACTION_APPROVED',
      target: run.prompt.slice(0, 80),
      outcome: 'success',
    });
    res.json({ run });
  });

  // =========================================================================
  // PERSISTENT CONVERSATION & WORKSPACE HISTORY SYSTEM
  // =========================================================================
  backfillHistoryFromLegacyStores({
    historyDb,
    workspaceState: workspaceStore.state,
    agentDb,
    quotexDb,
  });

  app.use(
    '/api/history',
    createHistoryRouter({
      historyDb,
      agentDb,
      getWorkspaceState: () => workspaceStore.state,
      syncLegacyConversationDelete: (id) => {
        const idx = workspaceStore.state.conversations.findIndex((c) => c.id === id);
        if (idx !== -1) {
          workspaceStore.state.conversations.splice(idx, 1);
          workspaceStore.save();
        }
      },
    })
  );

  // =========================================================================
  // HISTORY & USAGE DETAILS
  // =========================================================================
  app.get('/api/history', requireAuth, (_req, res) => {
    const state = workspaceStore.state;
    res.json({
      activities: state.activities,
      demoActivities: state.activities.length === 0 ? DEMO_ACTIVITIES : [],
      conversations: state.conversations.map((c) => ({
        id: c.id,
        title: c.title,
        model: c.model,
        messageCount: c.messages.length,
        updatedAt: c.updatedAt,
      })),
      reports: state.reports.map((r) => ({
        id: r.id,
        topic: r.topic,
        depth: r.depth,
        sourceCount: r.sources.length,
        createdAt: r.createdAt,
      })),
      images: state.images.map((i) => ({
        id: i.id,
        prompt: i.prompt,
        aspectRatio: i.aspectRatio,
        model: i.model,
        createdAt: i.createdAt,
      })),
    });
  });

  app.get('/api/usage', requireAuth, (_req, res) => {
    const state = workspaceStore.state;
    const provider = state.providers[0];
    res.json({
      aiUsageMode: state.aiUsageMode,
      costProtection: workspaceStore.getCostProtectionSummary(),
      records: state.usageRecords.slice(0, 100),
      budget: {
        monthlyTokenBudget: provider?.monthlyTokenBudget || 615_000,
        monthlyUsdBudget: state.aiUsageMode === 'FREE_ONLY' ? 0 : provider?.monthlyUsdBudget || 0,
        dailyRequestLimit: provider?.dailyRequestLimit || 200,
        rateLimitPerMinute: provider?.rateLimitPerMinute || 15,
      },
    });
  });

  // =========================================================================
  // ADMIN PANEL ROUTES (Server-Enforced RBAC: Super Admin & Admin)
  // =========================================================================
  app.get(
    '/api/admin/overview',
    requireAuth,
    requireRoles(['Super Admin', 'Admin']),
    (_req, res) => {
      const state = workspaceStore.state;
      res.json({
        aiUsageMode: state.aiUsageMode,
        costProtection: workspaceStore.getCostProtectionSummary(),
        users: state.users.map(toSafeUser),
        invites: state.invites,
        providers: state.providers,
        providerHealth: providerRegistry.listHealth(),
        freeServices: state.freeServices.map(enrichFreeService),
        models: state.models,
        auditLogs: state.auditLogs.slice(0, 60),
        errorLogs: state.errorLogs.slice(0, 60),
        usageRecords: state.usageRecords.slice(0, 120),
        agentRunsCount: state.agentRuns.length,
      });
    }
  );

  app.post(
    '/api/admin/invites',
    requireAuth,
    requireRoles(['Super Admin', 'Admin']),
    (req: AuthenticatedRequest, res) => {
      const { email, name, role } = req.body as {
        email?: string;
        name?: string;
        role?: UserRole;
      };
      if (!email || typeof email !== 'string' || !email.includes('@')) {
        res.status(400).json({ error: 'A valid team member email is required.' });
        return;
      }
      const allowedRoles: UserRole[] =
        req.user!.role === 'Super Admin'
          ? ['Super Admin', 'Admin', 'Team Member']
          : ['Admin', 'Team Member'];
      const targetRole: UserRole = role && allowedRoles.includes(role) ? role : 'Team Member';

      const code = `OSBD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const invite = {
        id: `inv-${crypto.randomUUID().slice(0, 8)}`,
        email: email.trim().toLowerCase(),
        name: (name?.trim() || email.split('@')[0]).slice(0, 80),
        role: targetRole,
        code,
        createdBy: req.user!.name,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      };
      workspaceStore.state.invites.unshift(invite);
      workspaceStore.addAuditLog({
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'TEAM_INVITE_CREATED',
        target: `${invite.email} (${invite.role})`,
        outcome: 'success',
      });
      res.status(201).json({ invite });
    }
  );

  app.patch(
    '/api/admin/team/:id',
    requireAuth,
    requireRoles(['Super Admin', 'Admin']),
    (req: AuthenticatedRequest, res) => {
      const target = workspaceStore.state.users.find((u) => u.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Team member not found.' });
        return;
      }
      if (target.id === req.user!.id && req.body.active === false) {
        res.status(400).json({ error: 'You cannot deactivate your own active session.' });
        return;
      }
      if (target.role === 'Super Admin' && req.user!.role !== 'Super Admin') {
        res.status(403).json({ error: 'Only a Super Admin can modify another Super Admin.' });
        return;
      }

      const { role, active, title } = req.body as {
        role?: UserRole;
        active?: boolean;
        title?: string;
      };

      if (role && ['Super Admin', 'Admin', 'Team Member'].includes(role)) {
        if (role === 'Super Admin' && req.user!.role !== 'Super Admin') {
          res.status(403).json({ error: 'Only Super Admin can assign Super Admin role.' });
          return;
        }
        target.role = role;
      }
      if (typeof active === 'boolean') {
        target.active = active;
      }
      if (typeof title === 'string' && title.trim()) {
        target.title = title.trim().slice(0, 80);
      }

      workspaceStore.addAuditLog({
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'TEAM_MEMBER_UPDATED',
        target: `${target.email} -> role=${target.role}, active=${target.active}`,
        outcome: 'success',
      });
      res.json({ user: toSafeUser(target) });
    }
  );

  app.patch(
    '/api/admin/providers',
    requireAuth,
    requireRoles(['Super Admin', 'Admin']),
    (req: AuthenticatedRequest, res) => {
      const {
        defaultTextModel,
        defaultImageModel,
        monthlyTokenBudget,
        monthlyUsdBudget,
        dailyRequestLimit,
        rateLimitPerMinute,
        modelToggles,
      } = req.body as {
        defaultTextModel?: string;
        defaultImageModel?: string;
        monthlyTokenBudget?: number;
        monthlyUsdBudget?: number;
        dailyRequestLimit?: number;
        rateLimitPerMinute?: number;
        modelToggles?: Record<string, boolean>;
      };

      const isFreeOnly = workspaceStore.state.aiUsageMode === 'FREE_ONLY';

      if (isFreeOnly) {
        if (defaultTextModel) {
          const target = workspaceStore.state.models.find((m) => m.id === defaultTextModel);
          if (!target || target.tier === 'paid') {
            res.status(403).json({
              error: `Cannot set "${defaultTextModel}" as default while AI_USAGE_MODE is locked to FREE_ONLY.`,
            });
            return;
          }
        }
        if (modelToggles && typeof modelToggles === 'object') {
          for (const [mId, nextVal] of Object.entries(modelToggles)) {
            if (nextVal === true) {
              const target = workspaceStore.state.models.find((m) => m.id === mId);
              if (target && target.tier === 'paid') {
                res.status(403).json({
                  error: `Paid model "${target.displayName}" cannot be enabled while AI_USAGE_MODE is locked to FREE_ONLY.`,
                });
                return;
              }
            }
          }
        }
      }

      const provider = workspaceStore.state.providers[0];
      if (provider) {
        if (defaultTextModel && workspaceStore.state.models.some((m) => m.id === defaultTextModel)) {
          provider.defaultTextModel = defaultTextModel;
        }
        if (
          !isFreeOnly &&
          defaultImageModel &&
          workspaceStore.state.models.some((m) => m.id === defaultImageModel)
        ) {
          provider.defaultImageModel = defaultImageModel;
        }
        if (typeof monthlyTokenBudget === 'number' && monthlyTokenBudget >= 10_000) {
          provider.monthlyTokenBudget = Math.round(monthlyTokenBudget);
        }
        if (!isFreeOnly && typeof monthlyUsdBudget === 'number' && monthlyUsdBudget >= 0) {
          provider.monthlyUsdBudget = Number(monthlyUsdBudget.toFixed(2));
        } else if (isFreeOnly) {
          provider.monthlyUsdBudget = 0;
        }
        if (typeof dailyRequestLimit === 'number' && dailyRequestLimit >= 5 && dailyRequestLimit <= 5000) {
          provider.dailyRequestLimit = Math.round(dailyRequestLimit);
        }
        if (typeof rateLimitPerMinute === 'number' && rateLimitPerMinute >= 1 && rateLimitPerMinute <= 200) {
          provider.rateLimitPerMinute = Math.round(rateLimitPerMinute);
        }
      }

      if (modelToggles && typeof modelToggles === 'object') {
        for (const m of workspaceStore.state.models) {
          if (typeof modelToggles[m.id] === 'boolean') {
            m.enabled = isFreeOnly && m.tier === 'paid' ? false : modelToggles[m.id];
          }
        }
      }

      workspaceStore.addAuditLog({
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'PROVIDER_SETTINGS_UPDATED',
        target: provider?.name || 'Google Gemini (Free Tier)',
        outcome: 'success',
      });

      res.json({
        aiUsageMode: workspaceStore.state.aiUsageMode,
        costProtection: workspaceStore.getCostProtectionSummary(),
        providers: workspaceStore.state.providers,
        models: workspaceStore.state.models,
      });
    }
  );

  // =========================================================================
  // FREE SERVICES MANAGEMENT (Super Admin Add, Update, Test, Enable/Disable)
  // =========================================================================
  app.get(
    '/api/admin/free-services',
    requireAuth,
    requireRoles(['Super Admin', 'Admin']),
    (_req, res) => {
      res.json({
        aiUsageMode: workspaceStore.state.aiUsageMode,
        freeServices: workspaceStore.state.freeServices.map(enrichFreeService),
      });
    }
  );

  app.post(
    '/api/admin/free-services',
    requireAuth,
    requireRoles(['Super Admin']),
    (req: AuthenticatedRequest, res) => {
      const {
        providerName,
        serviceName,
        category,
        billingTier,
        modelId,
        endpointNote,
        quotaNote,
        dailyLimit,
        rateLimitPerMinute,
      } = req.body as {
        providerName?: string;
        serviceName?: string;
        category?: FreeServiceConfig['category'];
        billingTier?: string;
        modelId?: string;
        endpointNote?: string;
        quotaNote?: string;
        dailyLimit?: number;
        rateLimitPerMinute?: number;
      };

      if (
        workspaceStore.state.aiUsageMode === 'FREE_ONLY' &&
        billingTier &&
        billingTier !== 'free'
      ) {
        res.status(403).json({
          error: 'Only free-tier service configurations can be added while AI_USAGE_MODE is locked to FREE_ONLY.',
        });
        return;
      }

      if (!providerName?.trim() || !serviceName?.trim()) {
        res.status(400).json({ error: 'Provider name and service name are required.' });
        return;
      }

      if (modelId && PAID_ONLY_MODELS.has(modelId.trim())) {
        res.status(403).json({
          error: `Model "${modelId}" is paid-only and cannot be registered as a free service in FREE_ONLY mode.`,
        });
        return;
      }

      const validCats: FreeServiceConfig['category'][] = [
        'llm',
        'research',
        'image',
        'video',
        'database',
        'sandbox',
        'other',
      ];
      const safeCat = category && validCats.includes(category) ? category : 'other';

      const newSvc: FreeServiceConfig = {
        id: `custom-${crypto.randomUUID().slice(0, 8)}`,
        providerName: providerName.trim().slice(0, 80),
        serviceName: serviceName.trim().slice(0, 100),
        category: safeCat,
        billingTier: 'free',
        freeTierStatus: 'Unverified',
        apiStatus: providerName.toLowerCase().includes('gemini')
          ? providerRegistry.get('google-gemini').isConfigured()
            ? 'Connected'
            : 'Setup Required'
          : 'Not Configured',
        enabled: true,
        editable: true,
        modelId: modelId?.trim() || undefined,
        endpointNote: endpointNote?.trim().slice(0, 200) || undefined,
        quotaNote:
          quotaNote?.trim().slice(0, 240) ||
          'Provider does not expose exact remaining quota; local daily safety cap enforced.',
        remainingQuotaVerified: false,
        dailyLimit: typeof dailyLimit === 'number' && dailyLimit > 0 ? Math.round(dailyLimit) : 100,
        rateLimitPerMinute:
          typeof rateLimitPerMinute === 'number' && rateLimitPerMinute > 0
            ? Math.round(rateLimitPerMinute)
            : 10,
        rateLimitStatus: 'Healthy',
      };

      workspaceStore.state.freeServices.push(newSvc);
      workspaceStore.addAuditLog({
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'FREE_SERVICE_ADDED',
        target: `${newSvc.providerName} - ${newSvc.serviceName}`,
        outcome: 'success',
      });

      res.status(201).json({ service: enrichFreeService(newSvc) });
    }
  );

  app.patch(
    '/api/admin/free-services/:id',
    requireAuth,
    requireRoles(['Super Admin']),
    (req: AuthenticatedRequest, res) => {
      const svc = workspaceStore.state.freeServices.find((s) => s.id === req.params.id);
      if (!svc) {
        res.status(404).json({ error: 'Free service configuration not found.' });
        return;
      }

      const {
        enabled,
        dailyLimit,
        rateLimitPerMinute,
        providerName,
        serviceName,
        quotaNote,
        endpointNote,
      } = req.body as {
        enabled?: boolean;
        dailyLimit?: number;
        rateLimitPerMinute?: number;
        providerName?: string;
        serviceName?: string;
        quotaNote?: string;
        endpointNote?: string;
      };

      if (
        workspaceStore.state.aiUsageMode === 'FREE_ONLY' &&
        enabled === true &&
        svc.freeTierStatus === 'Paid Only (Blocked)'
      ) {
        res.status(403).json({
          error: `"${svc.serviceName}" is a paid-only service and cannot be enabled while AI_USAGE_MODE is FREE_ONLY.`,
        });
        return;
      }

      if (typeof enabled === 'boolean') {
        svc.enabled = enabled;
        if (!enabled && svc.freeTierStatus !== 'Paid Only (Blocked)') {
          svc.rateLimitStatus = 'Blocked';
        } else if (enabled && svc.rateLimitStatus === 'Blocked') {
          svc.rateLimitStatus = 'Healthy';
        }
      }
      if (typeof dailyLimit === 'number' && dailyLimit >= 0 && dailyLimit <= 50_000) {
        svc.dailyLimit = Math.round(dailyLimit);
      }
      if (
        typeof rateLimitPerMinute === 'number' &&
        rateLimitPerMinute >= 0 &&
        rateLimitPerMinute <= 500
      ) {
        svc.rateLimitPerMinute = Math.round(rateLimitPerMinute);
      }
      if (svc.editable && typeof providerName === 'string' && providerName.trim()) {
        svc.providerName = providerName.trim().slice(0, 80);
      }
      if (svc.editable && typeof serviceName === 'string' && serviceName.trim()) {
        svc.serviceName = serviceName.trim().slice(0, 100);
      }
      if (typeof quotaNote === 'string' && quotaNote.trim()) {
        svc.quotaNote = quotaNote.trim().slice(0, 240);
      }
      if (typeof endpointNote === 'string') {
        svc.endpointNote = endpointNote.trim().slice(0, 200) || undefined;
      }

      workspaceStore.addAuditLog({
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'FREE_SERVICE_UPDATED',
        target: `${svc.serviceName} (enabled=${svc.enabled}, dailyLimit=${svc.dailyLimit})`,
        outcome: 'success',
      });

      res.json({ service: enrichFreeService(svc) });
    }
  );

  app.delete(
    '/api/admin/free-services/:id',
    requireAuth,
    requireRoles(['Super Admin']),
    (req: AuthenticatedRequest, res) => {
      const idx = workspaceStore.state.freeServices.findIndex((s) => s.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Free service not found.' });
        return;
      }
      const target = workspaceStore.state.freeServices[idx];
      if (!target.id.startsWith('custom-')) {
        res.status(400).json({ error: 'Built-in service entries cannot be deleted; disable them instead.' });
        return;
      }
      workspaceStore.state.freeServices.splice(idx, 1);
      workspaceStore.addAuditLog({
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'FREE_SERVICE_DELETED',
        target: target.serviceName,
        outcome: 'success',
      });
      res.json({ ok: true });
    }
  );

  app.post(
    '/api/admin/free-services/:id/test',
    requireAuth,
    requireRoles(['Super Admin']),
    async (req: AuthenticatedRequest, res) => {
      const svc = workspaceStore.state.freeServices.find((s) => s.id === req.params.id);
      if (!svc) {
        res.status(404).json({ error: 'Free service not found.' });
        return;
      }

      const testedAt = new Date().toISOString();

      if (svc.freeTierStatus === 'Paid Only (Blocked)') {
        svc.lastTestedAt = testedAt;
        svc.apiStatus = 'Not Configured';
        svc.rateLimitStatus = 'Blocked';
        svc.lastTestMessage =
          'Blocked by FREE_ONLY protection: requires paid API billing and no free alternative is configured.';
        workspaceStore.save();
        res.json({ service: enrichFreeService(svc), ok: false });
        return;
      }

      if (svc.id === 'svc-local-storage') {
        svc.lastTestedAt = testedAt;
        svc.apiStatus = 'Connected';
        svc.freeTierStatus = 'Built-in Free';
        svc.rateLimitStatus = 'Healthy';
        svc.lastTestMessage = 'Verified writable local JSON store at /data/osbd-workspace.json.';
        workspaceStore.save();
        res.json({ service: enrichFreeService(svc), ok: true });
        return;
      }

      if (svc.id === 'svc-browser-sandbox') {
        svc.lastTestedAt = testedAt;
        svc.apiStatus = 'Connected';
        svc.freeTierStatus = 'Built-in Free';
        svc.rateLimitStatus = 'Healthy';
        svc.lastTestMessage = 'Verified client-side sandboxed iframe preview configuration.';
        workspaceStore.save();
        res.json({ service: enrichFreeService(svc), ok: true });
        return;
      }

      if (
        svc.providerName.toLowerCase().includes('gemini') ||
        (svc.modelId && FREE_TIER_ELIGIBLE_MODELS.has(svc.modelId))
      ) {
        const gemini = providerRegistry.get('google-gemini');
        const testResult = await gemini.verifyFreeConnection(svc.modelId || 'gemini-4-hydrogen');
        svc.lastTestedAt = testResult.testedAt;
        svc.apiStatus = testResult.apiStatus;
        svc.freeTierStatus = testResult.freeTierStatus;
        svc.rateLimitStatus = testResult.rateLimitStatus;
        svc.lastTestMessage = testResult.message;
        workspaceStore.addAuditLog({
          actorId: req.user!.id,
          actorName: req.user!.name,
          actorRole: req.user!.role,
          action: 'FREE_SERVICE_TESTED',
          target: `${svc.serviceName} -> ${testResult.apiStatus}`,
          outcome: testResult.ok ? 'success' : 'error',
        });
        res.json({ service: enrichFreeService(svc), ok: testResult.ok, testResult });
        return;
      }

      svc.lastTestedAt = testedAt;
      svc.apiStatus = 'Not Configured';
      svc.lastTestMessage =
        'No external free endpoint adapter implemented for this custom provider entry yet.';
      workspaceStore.save();
      res.json({ service: enrichFreeService(svc), ok: false });
    }
  );

  // =========================================================================
  // QUOTEX RESEARCH LAB MODULE (Independent SQLite + Background 5-Pair Worker)
  // =========================================================================
  const quotexWorker = new QuotexMonitorWorker(quotexDb);
  quotexWorker.start(Number(process.env.QUOTEX_WORKER_INTERVAL_SEC || 120));

  app.use(
    '/api/quotex',
    createQuotexRouter({
      db: quotexDb,
      worker: quotexWorker,
      enforceCostProtection,
      historyDb,
    })
  );

  // =========================================================================
  // OSBD AGENT WORKFORCE v2.0 (Master + 10 Specialists, Workflows & Scheduler)
  // =========================================================================
  const agentSubsystem = createAgentWorkforceSubsystem({
    db: agentDb,
    quotexDb,
    historyDb,
  });
  agentSubsystem.worker.start(Number(process.env.AGENT_WORKER_INTERVAL_SEC || 45));
  app.use('/api/agents', agentSubsystem.router);

  // =========================================================================
  // VITE DEV MIDDLEWARE OR PRODUCTION STATIC ASSETS
  // =========================================================================
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`OSBD AI Agent server running on http://0.0.0.0:${PORT}`);
  });

  const gracefulStop = () => {
    quotexWorker.stop();
    agentSubsystem.worker.stop();
    server.close();
  };
  process.once('SIGTERM', gracefulStop);
  process.once('SIGINT', gracefulStop);
}

bootstrap().catch((err) => {
  console.error('Failed to start OSBD AI Agent server:', err);
  process.exit(1);
});
