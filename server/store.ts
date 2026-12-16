import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type {
  AIModelConfig,
  AIUsageMode,
  ActivityCategory,
  ActivityRecord,
  AuditLogEntry,
  CodingProject,
  CostProtectionSummary,
  ErrorLogEntry,
  FreeServiceConfig,
  ProviderConfig,
  SafeUser,
  UsageRecord,
  WorkspaceStoreData,
  WorkspaceUser,
} from './types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'osbd-workspace.json');

export function toSafeUser(user: WorkspaceUser): SafeUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    title: user.title,
    avatarUrl: user.avatarUrl,
    active: user.active,
    createdAt: user.createdAt,
    lastActiveAt: user.lastActiveAt,
  };
}

export const DEFAULT_AI_USAGE_MODE: AIUsageMode = 'FREE_ONLY';

export const DEFAULT_PROVIDERS: ProviderConfig[] = [
  {
    id: 'google-gemini',
    name: 'Google Gemini (Free Tier)',
    vendor: 'Google AI',
    billingTier: 'free',
    active: true,
    defaultTextModel: 'gemini-3.5-flash-lite',
    defaultImageModel: 'gemini-3.1-flash-lite-image',
    defaultVideoModel: 'gemini-omni-1.2-flash',
    monthlyTokenBudget: 615_000,
    monthlyUsdBudget: 0,
    dailyRequestLimit: 200,
    rateLimitPerMinute: 15,
  },
];

export const DEFAULT_MODELS: AIModelConfig[] = [
  {
    id: 'gemini-4-hydrogen',
    providerId: 'google-gemini',
    displayName: 'Gemini 4 Flash',
    shortLabel: 'Gemini 4 Flash',
    description:
      'Verified free-tier eligible model for AI Chat, Coding Studio, grounded Research, and Image Analysis.',
    modality: 'text',
    tier: 'free',
    verifiedFree: true,
    enabled: true,
    supportsStreaming: true,
    supportsSearch: true,
    supportsThinking: true,
    inputCostPer1M: 0,
    outputCostPer1M: 0,
  },
  {
    id: 'gemini-3.5-flash-lite',
    providerId: 'google-gemini',
    displayName: 'Gemini 3.5 Flash Lite (Fast)',
    shortLabel: 'Flash Lite (Fast)',
    description:
      'Ultra-fast free-tier model (~1s response) for AI Chat, coding drafts, and quick Q&A.',
    modality: 'text',
    tier: 'free',
    verifiedFree: true,
    enabled: true,
    supportsStreaming: true,
    supportsSearch: true,
    supportsThinking: false,
    inputCostPer1M: 0,
    outputCostPer1M: 0,
  },
  {
    id: 'gemini-4-neon',
    providerId: 'google-gemini',
    displayName: 'Gemini 4 Pro',
    shortLabel: 'Gemini 4 Pro',
    description:
      'Advanced reasoning model (Paid API tier — strictly disabled and blocked in FREE_ONLY mode).',
    modality: 'text',
    tier: 'paid',
    verifiedFree: false,
    enabled: false,
    supportsStreaming: true,
    supportsSearch: true,
    supportsThinking: true,
    inputCostPer1M: 1.25,
    outputCostPer1M: 5.0,
  },
  {
    id: 'gemini-4-carbon',
    providerId: 'google-gemini',
    displayName: 'Gemini 4 Carbon',
    shortLabel: 'Gemini 4 Carbon',
    description:
      'Deep architecture & security model (Paid API tier — strictly disabled and blocked in FREE_ONLY mode).',
    modality: 'text',
    tier: 'paid',
    verifiedFree: false,
    enabled: false,
    supportsStreaming: true,
    supportsSearch: true,
    supportsThinking: true,
    inputCostPer1M: 2.5,
    outputCostPer1M: 10.0,
  },
  {
    id: 'gemini-3.1-flash-lite-image',
    providerId: 'google-gemini',
    displayName: 'Gemini Flash Image',
    shortLabel: 'Flash Image',
    description:
      'Raster image generation (Paid API tier — blocked in FREE_ONLY mode; no free raster image key connected).',
    modality: 'image',
    tier: 'paid',
    verifiedFree: false,
    enabled: false,
    supportsStreaming: false,
    supportsSearch: false,
    supportsThinking: false,
    inputCostPer1M: 0,
    outputCostPer1M: 0,
    perImageCost: 0.039,
  },
  {
    id: 'gemini-nano-banana-3',
    providerId: 'google-gemini',
    displayName: 'Nano Banana 3',
    shortLabel: 'Nano Banana 3',
    description:
      'High-resolution studio image generation (Paid API tier — blocked in FREE_ONLY mode).',
    modality: 'image',
    tier: 'paid',
    verifiedFree: false,
    enabled: false,
    supportsStreaming: false,
    supportsSearch: true,
    supportsThinking: true,
    inputCostPer1M: 0,
    outputCostPer1M: 0,
    perImageCost: 0.08,
  },
  {
    id: 'gemini-omni-1.2-flash',
    providerId: 'google-gemini',
    displayName: 'Gemini Omni 1.2 Flash',
    shortLabel: 'Omni 1.2 Video',
    description:
      'AI video generation (Paid API tier — blocked in FREE_ONLY mode).',
    modality: 'video',
    tier: 'paid',
    verifiedFree: false,
    enabled: false,
    supportsStreaming: false,
    supportsSearch: false,
    supportsThinking: false,
    inputCostPer1M: 0,
    outputCostPer1M: 0,
    perVideoCost: 0.35,
  },
];

export function buildDefaultFreeServices(hasGeminiKey: boolean): FreeServiceConfig[] {
  return [
    {
      id: 'svc-gemini-text',
      providerName: 'Google Gemini API',
      serviceName: 'AI Chat & Coding Assistant',
      category: 'llm',
      billingTier: 'free',
      freeTierStatus: hasGeminiKey ? 'Verified Free' : 'Unverified',
      apiStatus: hasGeminiKey ? 'Connected' : 'Setup Required',
      enabled: true,
      editable: true,
      modelId: 'gemini-4-hydrogen',
      endpointNote: 'Server-side GEMINI_API_KEY via @google/genai Interactions API',
      quotaNote:
        'Provider does not expose exact remaining free quota via API; local daily safety cap enforced.',
      remainingQuotaVerified: false,
      dailyLimit: 200,
      rateLimitPerMinute: 15,
      rateLimitStatus: 'Healthy',
    },
    {
      id: 'svc-gemini-vision',
      providerName: 'Google Gemini API',
      serviceName: 'Image Analysis & Prompt Studio',
      category: 'image',
      billingTier: 'free',
      freeTierStatus: hasGeminiKey ? 'Verified Free' : 'Unverified',
      apiStatus: hasGeminiKey ? 'Connected' : 'Setup Required',
      enabled: true,
      editable: true,
      modelId: 'gemini-4-hydrogen',
      endpointNote: 'Multimodal image understanding & creative prompt drafting on free tier',
      quotaNote:
        'Shares local daily safety limit; provider does not return exact remaining quota.',
      remainingQuotaVerified: false,
      dailyLimit: 80,
      rateLimitPerMinute: 10,
      rateLimitStatus: 'Healthy',
    },
    {
      id: 'svc-local-storage',
      providerName: 'Local Workspace Store',
      serviceName: 'File & Conversation Persistence',
      category: 'database',
      billingTier: 'free',
      freeTierStatus: 'Built-in Free',
      apiStatus: 'Connected',
      enabled: true,
      editable: false,
      endpointNote: 'Local JSON store (/data/osbd-workspace.json); replaceable with Supabase Free Tier',
      quotaNote: 'Bounded by container local disk (ephemeral across fresh container rebuilds).',
      remainingQuotaVerified: false,
      dailyLimit: 10000,
      rateLimitPerMinute: 120,
      rateLimitStatus: 'Healthy',
    },
    {
      id: 'svc-browser-sandbox',
      providerName: 'Browser Iframe Sandbox',
      serviceName: 'HTML / CSS / JS Live Preview',
      category: 'sandbox',
      billingTier: 'free',
      freeTierStatus: 'Built-in Free',
      apiStatus: 'Connected',
      enabled: true,
      editable: false,
      endpointNote: 'Client-side sandboxed iframe; zero external server or container billing',
      quotaNote: 'Unlimited client-side browser preview; Node/Python execution requires external runner.',
      remainingQuotaVerified: true,
      dailyLimit: 10000,
      rateLimitPerMinute: 120,
      rateLimitStatus: 'Healthy',
    },
    {
      id: 'svc-image-gen',
      providerName: 'None Configured',
      serviceName: 'Raster AI Image Generation',
      category: 'image',
      billingTier: 'free',
      freeTierStatus: 'Paid Only (Blocked)',
      apiStatus: 'Not Configured',
      enabled: false,
      editable: true,
      endpointNote: 'Gemini image models require paid billing; no free raster image API connected',
      quotaNote: 'Blocked in FREE_ONLY mode to prevent unexpected charges.',
      remainingQuotaVerified: false,
      dailyLimit: 0,
      rateLimitPerMinute: 0,
      rateLimitStatus: 'Blocked',
    },
    {
      id: 'svc-video-gen',
      providerName: 'None Configured',
      serviceName: 'AI Video Synthesis',
      category: 'video',
      billingTier: 'free',
      freeTierStatus: 'Paid Only (Blocked)',
      apiStatus: 'Not Configured',
      enabled: false,
      editable: false,
      endpointNote: 'Gemini Omni 1.2 Flash requires paid billing; no free video API available',
      quotaNote: 'Blocked in FREE_ONLY mode to prevent unexpected charges.',
      remainingQuotaVerified: false,
      dailyLimit: 0,
      rateLimitPerMinute: 0,
      rateLimitStatus: 'Blocked',
    },
  ];
}

function createStarterProject(ownerId: string, now: string): CodingProject {
  return {
    id: 'proj-osbd-agency-site',
    userId: ownerId,
    name: 'OSBD Digital Agency Landing',
    description: 'Starter interactive client showcase template ready for live preview and AI editing.',
    framework: 'HTML / CSS / JS',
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
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>OSBD Digital Agency</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <header class="nav">
    <div class="brand">OSBD Digital Agency</div>
    <button id="ctaBtn" class="cta">Start a Project</button>
  </header>
  <main class="hero">
    <p class="kicker">Digital Product Engineering</p>
    <h1>We design and ship resilient web platforms.</h1>
    <p class="lead">Strategy, full-stack engineering, and applied AI systems built for ambitious teams.</p>
    <div class="metrics">
      <div><strong>48+</strong><span>Client Launches</span></div>
      <div><strong>99.9%</strong><span>Production Uptime</span></div>
      <div><strong>14 days</strong><span>Average Prototype Cycle</span></div>
    </div>
  </main>
  <script src="app.js"></script>
</body>
</html>`,
      },
      {
        path: 'styles.css',
        language: 'css',
        updatedAt: now,
        content: `:root {
  --bg: #080d1a;
  --surface: #11182c;
  --accent: #3b82f6;
  --text: #f1f5f9;
  --muted: #94a3b8;
}
* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  font-family: system-ui, -apple-system, sans-serif;
  background: radial-gradient(circle at top right, #132347, var(--bg) 60%);
  color: var(--text);
  min-height: 100vh;
  padding: 2rem;
}
.nav {
  display: flex;
  justify-content: space-between;
  align-items: center;
  max-width: 960px;
  margin: 0 auto 4rem;
}
.brand { font-weight: 700; letter-spacing: -0.02em; }
.cta {
  background: var(--accent);
  color: #fff;
  border: 0;
  padding: 0.65rem 1.25rem;
  border-radius: 10px;
  font-weight: 600;
  cursor: pointer;
}
.hero { max-width: 720px; margin: 0 auto; }
.kicker { color: #60a5fa; font-size: 0.85rem; margin-bottom: 0.75rem; font-weight: 600; }
h1 { font-size: 2.5rem; line-height: 1.15; margin-bottom: 1rem; }
.lead { color: var(--muted); font-size: 1.05rem; line-height: 1.6; margin-bottom: 2.5rem; }
.metrics {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 1rem;
  border-top: 1px solid rgba(148,163,184,0.18);
  padding-top: 1.5rem;
}
.metrics strong { display: block; font-size: 1.5rem; color: #fff; }
.metrics span { color: var(--muted); font-size: 0.85rem; }`,
      },
      {
        path: 'app.js',
        language: 'javascript',
        updatedAt: now,
        content: `document.getElementById('ctaBtn')?.addEventListener('click', () => {
  const btn = document.getElementById('ctaBtn');
  if (btn) {
    btn.textContent = 'Discovery Request Logged';
    btn.style.background = '#10b981';
  }
});`,
      },
    ],
  };
}

export const DEMO_ACTIVITIES: ActivityRecord[] = [
  {
    id: 'demo-act-1',
    userId: 'user-osbd-admin',
    userName: 'OSBD Team',
    category: 'coding',
    title: 'Website for OSBD Digital Agency',
    status: 'Completed',
    targetId: 'proj-osbd-agency-site',
    createdAt: new Date(Date.now() - 2 * 60_000).toISOString(),
    updatedAt: new Date(Date.now() - 2 * 60_000).toISOString(),
    isDemo: true,
  },
  {
    id: 'demo-act-3',
    userId: 'user-osbd-admin',
    userName: 'OSBD Team',
    category: 'image',
    title: 'Social Media Banner Design',
    status: 'Completed',
    createdAt: new Date(Date.now() - 60 * 60_000).toISOString(),
    updatedAt: new Date(Date.now() - 60 * 60_000).toISOString(),
    isDemo: true,
  },
  {
    id: 'demo-act-4',
    userId: 'user-osbd-admin',
    userName: 'OSBD Team',
    category: 'chat',
    title: 'Python Debug Help',
    status: 'Completed',
    createdAt: new Date(Date.now() - 120 * 60_000).toISOString(),
    updatedAt: new Date(Date.now() - 120 * 60_000).toISOString(),
    isDemo: true,
  },
];

function hasConfiguredGeminiKey(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

function buildInitialStore(): WorkspaceStoreData {
  const now = new Date().toISOString();
  const initialAdmin: WorkspaceUser = {
    id: 'user-osbd-admin',
    name: 'OSBD Team',
    email: 'admin@osbd.agency',
    role: 'Super Admin',
    title: 'Lead AI Architect',
    avatarUrl: '/src/assets/images/avatar_osbd_admin_1797358698345.jpg',
    active: true,
    createdAt: now,
    lastActiveAt: now,
  };

  const secondaryAdmin: WorkspaceUser = {
    id: 'user-osbd-eng',
    name: 'Nadia Rahman',
    email: 'nadia@osbd.agency',
    role: 'Admin',
    title: 'Principal Full-Stack Engineer',
    active: true,
    createdAt: now,
    lastActiveAt: now,
  };

  const teamMember: WorkspaceUser = {
    id: 'user-osbd-design',
    name: 'Tariq Hasan',
    email: 'tariq@osbd.agency',
    role: 'Team Member',
    title: 'Product Designer & Strategist',
    active: true,
    createdAt: now,
    lastActiveAt: now,
  };

  const hasKey = hasConfiguredGeminiKey();

  return {
    aiUsageMode: DEFAULT_AI_USAGE_MODE,
    adminClaimed: false,
    users: [initialAdmin, secondaryAdmin, teamMember],
    invites: [],
    providers: structuredClone(DEFAULT_PROVIDERS),
    freeServices: buildDefaultFreeServices(hasKey),
    models: structuredClone(DEFAULT_MODELS),
    conversations: [],
    projects: [createStarterProject(initialAdmin.id, now)],
    reports: [],
    images: [],
    videos: [],
    activities: [],
    usageRecords: [],
    agentRuns: [],
    auditLogs: [
      {
        id: `audit-${crypto.randomUUID().slice(0, 8)}`,
        actorId: initialAdmin.id,
        actorName: initialAdmin.name,
        actorRole: initialAdmin.role,
        action: 'WORKSPACE_INITIALIZED',
        target: 'OSBD AI Agent (FREE_ONLY Mode)',
        outcome: 'success',
        createdAt: now,
      },
    ],
    errorLogs: [],
  };
}

class WorkspaceStore {
  private data: WorkspaceStoreData;

  constructor() {
    this.data = this.loadFromDisk();
  }

  private migrateStore(parsed: WorkspaceStoreData): WorkspaceStoreData {
    // Enforce global FREE_ONLY lock for current business policy
    parsed.aiUsageMode = 'FREE_ONLY';

    const hasKey = hasConfiguredGeminiKey();

    // Normalize providers
    if (!Array.isArray(parsed.providers) || parsed.providers.length === 0) {
      parsed.providers = structuredClone(DEFAULT_PROVIDERS);
    } else {
      const p = parsed.providers[0];
      p.billingTier = 'free';
      p.name = 'Google Gemini (Free Tier)';
      p.monthlyUsdBudget = 0;
      if (typeof p.dailyRequestLimit !== 'number' || p.dailyRequestLimit <= 0) {
        p.dailyRequestLimit = 200;
      }
      if (typeof p.rateLimitPerMinute !== 'number' || p.rateLimitPerMinute <= 0) {
        p.rateLimitPerMinute = 15;
      }
      if (
        !p.defaultTextModel ||
        p.defaultTextModel === 'gemini-4-neon' ||
        p.defaultTextModel === 'gemini-4-carbon' ||
        p.defaultTextModel === 'gemini-4-hydrogen'
      ) {
        p.defaultTextModel = 'gemini-3.5-flash-lite';
      }
    }

    // Reconcile models with FREE_ONLY rules (block all paid models)
    const defaultModelMap = new Map(DEFAULT_MODELS.map((m) => [m.id, m]));
    const existingModelMap = new Map(parsed.models.map((m) => [m.id, m]));
    parsed.models = DEFAULT_MODELS.map((def) => {
      const existing = existingModelMap.get(def.id);
      if (!existing) return { ...def };
      const isPaid = def.tier === 'paid';
      return {
        ...def,
        // Preserve user enable/disable ONLY for verified free models; paid models must remain disabled in FREE_ONLY
        enabled: isPaid ? false : existing.enabled,
      };
    });
    // Preserve any non-default models if safe, enforcing paid disabled in FREE_ONLY
    for (const m of existingModelMap.values()) {
      if (!defaultModelMap.has(m.id)) {
        const normalizedTier = (m.tier as string) === 'standard' ? 'free' : m.tier;
        parsed.models.push({
          ...m,
          tier: normalizedTier,
          enabled: normalizedTier === 'paid' ? false : m.enabled,
        });
      }
    }

    // Reconcile freeServices registry
    const defaults = buildDefaultFreeServices(hasKey);
    if (!Array.isArray(parsed.freeServices) || parsed.freeServices.length === 0) {
      parsed.freeServices = defaults;
    } else {
      const existingSvc = new Map(parsed.freeServices.map((s) => [s.id, s]));
      const merged: FreeServiceConfig[] = [];
      for (const def of defaults) {
        const cur = existingSvc.get(def.id);
        if (!cur) {
          merged.push(def);
        } else {
          // Keep user's editable toggles/limits and test timestamps, refresh live key status if needed
          const nextApiStatus =
            cur.providerName.includes('Gemini') && cur.apiStatus !== 'Error' && cur.apiStatus !== 'Quota Exhausted'
              ? hasKey
                ? 'Connected'
                : 'Setup Required'
              : cur.apiStatus;
          merged.push({
            ...def,
            ...cur,
            billingTier: 'free',
            apiStatus: nextApiStatus,
          });
        }
      }
      // Keep any Super Admin custom-added free services
      for (const cur of parsed.freeServices) {
        if (!defaults.some((d) => d.id === cur.id)) {
          merged.push({ ...cur, billingTier: 'free' });
        }
      }
      parsed.freeServices = merged;
    }

    return parsed;
  }

  private loadFromDisk(): WorkspaceStoreData {
    try {
      if (fs.existsSync(STORE_PATH)) {
        const raw = fs.readFileSync(STORE_PATH, 'utf-8');
        const parsed = JSON.parse(raw) as WorkspaceStoreData;
        if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.models)) {
          const migrated = this.migrateStore(parsed);
          this.saveToDisk(migrated);
          return migrated;
        }
      }
    } catch {
      // Fall back to fresh store if corrupted
    }
    const fresh = buildInitialStore();
    this.saveToDisk(fresh);
    return fresh;
  }

  private saveToDisk(data: WorkspaceStoreData) {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      fs.writeFileSync(STORE_PATH, JSON.stringify(data, null, 2), 'utf-8');
    } catch (err) {
      console.error('Failed to persist workspace store:', err);
    }
  }

  get state(): WorkspaceStoreData {
    return this.data;
  }

  save() {
    this.saveToDisk(this.data);
  }

  addActivity(record: Omit<ActivityRecord, 'id' | 'createdAt' | 'updatedAt'>): ActivityRecord {
    const now = new Date().toISOString();
    const item: ActivityRecord = {
      ...record,
      id: `act-${crypto.randomUUID().slice(0, 8)}`,
      createdAt: now,
      updatedAt: now,
      isDemo: false,
    };
    this.data.activities.unshift(item);
    if (this.data.activities.length > 200) {
      this.data.activities.length = 200;
    }
    this.save();
    return item;
  }

  recordUsage(entry: Omit<UsageRecord, 'id' | 'createdAt'>): UsageRecord {
    const item: UsageRecord = {
      ...entry,
      id: `usg-${crypto.randomUUID().slice(0, 8)}`,
      createdAt: new Date().toISOString(),
    };
    this.data.usageRecords.unshift(item);
    if (this.data.usageRecords.length > 1000) {
      this.data.usageRecords.length = 1000;
    }
    this.save();
    return item;
  }

  addAuditLog(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>): AuditLogEntry {
    const item: AuditLogEntry = {
      ...entry,
      id: `aud-${crypto.randomUUID().slice(0, 8)}`,
      createdAt: new Date().toISOString(),
    };
    this.data.auditLogs.unshift(item);
    if (this.data.auditLogs.length > 500) {
      this.data.auditLogs.length = 500;
    }
    this.save();
    return item;
  }

  getDailyRequestsCount(categories?: ActivityCategory[]): number {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const minTs = startOfDay.getTime();
    return this.data.usageRecords.filter((r) => {
      const matchDay = new Date(r.createdAt).getTime() >= minTs;
      if (!matchDay) return false;
      if (!categories || categories.length === 0) return true;
      return categories.includes(r.category);
    }).length;
  }

  getCostProtectionSummary(): CostProtectionSummary {
    const provider = this.data.providers[0];
    const dailyRequestLimit = provider?.dailyRequestLimit || 200;
    const dailyRequestsUsed = this.getDailyRequestsCount();
    const dailyPercentUsed =
      dailyRequestLimit > 0
        ? Math.min(100, Math.round((dailyRequestsUsed / dailyRequestLimit) * 100))
        : 100;
    const approachingLimit = dailyRequestLimit > 0 && dailyRequestsUsed >= dailyRequestLimit * 0.8;
    const quotaExhausted = dailyRequestLimit > 0 && dailyRequestsUsed >= dailyRequestLimit;
    const blockedPaidModelsCount = this.data.models.filter((m) => m.tier === 'paid').length;

    const warnings: string[] = [];
    if (quotaExhausted) {
      warnings.push(
        `Daily free-tier safety cap (${dailyRequestsUsed}/${dailyRequestLimit} requests) reached. Further AI calls are paused until tomorrow or until Super Admin adjusts the free cap.`
      );
    } else if (approachingLimit) {
      warnings.push(
        `Approaching daily free-tier request cap (${dailyRequestsUsed}/${dailyRequestLimit} requests used today).`
      );
    }
    if (!hasConfiguredGeminiKey()) {
      warnings.push(
        'GEMINI_API_KEY is not configured in server secrets. Free-tier Gemini endpoints require a free Google AI Studio key.'
      );
    }

    return {
      aiUsageMode: this.data.aiUsageMode,
      dailyRequestsUsed,
      dailyRequestLimit,
      dailyPercentUsed,
      approachingLimit,
      quotaExhausted,
      blockedPaidModelsCount,
      warnings,
    };
  }

  addErrorLog(entry: Omit<ErrorLogEntry, 'id' | 'createdAt'>): ErrorLogEntry {
    const item: ErrorLogEntry = {
      ...entry,
      id: `err-${crypto.randomUUID().slice(0, 8)}`,
      createdAt: new Date().toISOString(),
    };
    this.data.errorLogs.unshift(item);
    if (this.data.errorLogs.length > 300) {
      this.data.errorLogs.length = 300;
    }
    this.save();
    return item;
  }
}

export const workspaceStore = new WorkspaceStore();
