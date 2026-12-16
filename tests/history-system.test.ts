import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import { AgentWorkforceDatabase } from '../server/agents/db.ts';
import { signSessionToken } from '../server/auth.ts';
import { backfillHistoryFromLegacyStores } from '../server/history/backfill.ts';
import { generateConciseTitle, HistoryDatabase } from '../server/history/db.ts';
import { createHistoryRouter } from '../server/history/routes.ts';
import { QuotexDatabase } from '../server/quotex/db.ts';
import { workspaceStore } from '../server/store.ts';
import type { WorkspaceStoreData, WorkspaceUser } from '../server/types.ts';

function createTestUser(id: string, name: string, role: WorkspaceUser['role']): WorkspaceUser {
  const now = new Date().toISOString();
  return {
    id,
    name,
    email: `${id}@osbd.test`,
    role,
    title: role,
    active: true,
    createdAt: now,
    lastActiveAt: now,
  };
}

function createHarness() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'osbd-history-test-'));
  const attachmentDir = path.join(tmpRoot, 'attachments');
  const agentDb = new AgentWorkforceDatabase(':memory:', path.join(tmpRoot, 'agent-files'));
  const historyDb = new HistoryDatabase(agentDb.db, attachmentDir);
  const quotexDb = new QuotexDatabase(':memory:');

  const memberA = createTestUser('usr-test-member-a', 'Member Alpha', 'Team Member');
  const memberB = createTestUser('usr-test-member-b', 'Member Beta', 'Team Member');
  const adminUser = createTestUser('usr-test-admin', 'Admin Chief', 'Admin');

  const originalUsers = [...workspaceStore.state.users];
  workspaceStore.state.users.push(memberA, memberB, adminUser);

  const mockWorkspace: WorkspaceStoreData = {
    aiUsageMode: 'FREE_ONLY',
    adminClaimed: false,
    users: [...workspaceStore.state.users],
    invites: [],
    providers: [],
    freeServices: [],
    models: [],
    conversations: [
      {
        id: 'legacy-chat-1',
        userId: memberA.id,
        title: 'Legacy Chat Session',
        model: 'gemini-3.5-flash-lite',
        messages: [
          {
            id: 'legacy-msg-1',
            role: 'user',
            content: 'Summarize Q4 agency deliverables',
            createdAt: '2026-10-01T10:00:00.000Z',
          },
          {
            id: 'legacy-msg-2',
            role: 'assistant',
            content: 'Here is the summary of Q4 deliverables.',
            createdAt: '2026-10-01T10:00:05.000Z',
          },
        ],
        createdAt: '2026-10-01T10:00:00.000Z',
        updatedAt: '2026-10-01T10:00:05.000Z',
      },
    ],
    projects: [
      {
        id: 'proj-existing-1',
        userId: memberA.id,
        name: 'Existing Coding Project',
        description: 'Test project',
        framework: 'HTML / CSS / JS',
        files: [],
        createdAt: '2026-10-01T10:00:00.000Z',
        updatedAt: '2026-10-01T10:00:00.000Z',
      },
    ],
    reports: [],
    images: [],
    videos: [],
    activities: [],
    usageRecords: [],
    agentRuns: [],
    auditLogs: [],
    errorLogs: [],
  };

  const app = express();
  app.use(express.json());
  app.use(
    '/api/history',
    createHistoryRouter({
      historyDb,
      agentDb,
      getWorkspaceState: () => mockWorkspace,
    })
  );

  const server = app.listen(0);
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const cleanup = () => {
    server.close();
    workspaceStore.state.users.splice(0, workspaceStore.state.users.length, ...originalUsers);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  };

  return {
    tmpRoot,
    attachmentDir,
    agentDb,
    historyDb,
    quotexDb,
    mockWorkspace,
    memberA,
    memberB,
    adminUser,
    tokenA: signSessionToken(memberA.id),
    tokenB: signSessionToken(memberB.id),
    tokenAdmin: signSessionToken(adminUser.id),
    baseUrl,
    cleanup,
  };
}

test('History DB: concise auto-title generation and rename persistence', () => {
  const h = createHarness();
  try {
    const title1 = generateConciseTitle(
      'Can you help me build a responsive pricing table component in Tailwind?',
      'coding_studio'
    );
    assert.ok(title1.length > 0 && title1.length <= 56);
    assert.ok(!/^can you/i.test(title1));

    const conv = h.historyDb.createConversation({
      userId: h.memberA.id,
      userName: h.memberA.name,
      firstPromptForTitle: 'Analyze EUR/USD 1m RSI divergence patterns',
      module: 'quotex_lab',
    });
    assert.equal(conv.titleEdited, false);

    const renamed = h.historyDb.updateConversation(conv.id, { title: 'Custom EUR/USD Research' });
    assert.ok(renamed);
    assert.equal(renamed.title, 'Custom EUR/USD Research');
    assert.equal(renamed.titleEdited, true);

    // Subsequent user message must NOT overwrite manually edited title
    h.historyDb.upsertMessage({
      conversationId: conv.id,
      role: 'user',
      content: 'Follow-up prompt that should not overwrite custom title',
    });
    const afterFollowUp = h.historyDb.getConversation(conv.id);
    assert.equal(afterFollowUp?.title, 'Custom EUR/USD Research');
  } finally {
    h.cleanup();
  }
});

test('History DB: incremental message save, duplicate prevention, and interrupted partial text preservation', () => {
  const h = createHarness();
  try {
    const conv = h.historyDb.createConversation({
      userId: h.memberA.id,
      userName: h.memberA.name,
      module: 'ai_chat',
      status: 'streaming',
    });

    const uMsg = h.historyDb.upsertMessage({
      id: 'msg-retry-same-id',
      conversationId: conv.id,
      role: 'user',
      content: 'Draft a launch checklist',
      status: 'completed',
    });
    // Retry with same ID must NOT create duplicate message rows
    const uMsgRetry = h.historyDb.upsertMessage({
      id: 'msg-retry-same-id',
      conversationId: conv.id,
      role: 'user',
      content: 'Draft a launch checklist',
      status: 'completed',
    });
    assert.equal(uMsg.seq, uMsgRetry.seq);

    // Partial assistant response interrupted mid-stream
    h.historyDb.upsertMessage({
      id: 'msg-stream-part',
      conversationId: conv.id,
      role: 'assistant',
      content: 'Step 1: Verify SSL certificates...',
      status: 'streaming',
    });
    h.historyDb.upsertMessage({
      id: 'msg-stream-part',
      conversationId: conv.id,
      role: 'assistant',
      content: 'Step 1: Verify SSL certificates and DNS records...',
      status: 'interrupted',
    });
    h.historyDb.updateConversation(conv.id, { status: 'interrupted' });

    const page = h.historyDb.getMessages(conv.id, { limit: 50 });
    assert.equal(page.totalMessages, 2);
    assert.equal(page.messages[1].status, 'interrupted');
    assert.ok(page.messages[1].content.includes('DNS records'));
    assert.equal(h.historyDb.getConversation(conv.id)?.status, 'interrupted');
  } finally {
    h.cleanup();
  }
});

test('History DB: cross-module storage, idempotent backfill, pin/archive ordering, and path traversal safety', () => {
  const h = createHarness();
  try {
    // Run backfill twice; count must stay identical
    backfillHistoryFromLegacyStores({
      historyDb: h.historyDb,
      workspaceState: h.mockWorkspace,
      agentDb: h.agentDb,
      quotexDb: h.quotexDb,
    });
    backfillHistoryFromLegacyStores({
      historyDb: h.historyDb,
      workspaceState: h.mockWorkspace,
      agentDb: h.agentDb,
      quotexDb: h.quotexDb,
    });

    const backfilled = h.historyDb.listConversations({ userId: h.memberA.id, archived: false });
    assert.equal(backfilled.total, 1);
    assert.equal(backfilled.conversations[0].id, 'legacy-chat-1');

    // Create conversations across all modules
    const modules = [
      'agent_mode',
      'coding_studio',
      'image_studio',
      'video_studio',
      'quotex_lab',
    ] as const;
    const createdIds: string[] = [];
    for (const mod of modules) {
      const c = h.historyDb.createConversation({
        userId: h.memberA.id,
        module: mod,
        firstPromptForTitle: `Work session for ${mod}`,
      });
      createdIds.push(c.id);
    }

    // Pin the oldest one; it must come first
    h.historyDb.updateConversation('legacy-chat-1', { isPinned: true });
    const listAfterPin = h.historyDb.listConversations({ userId: h.memberA.id, archived: false });
    assert.equal(listAfterPin.conversations[0].id, 'legacy-chat-1');
    assert.equal(listAfterPin.conversations[0].isPinned, true);

    // Archive one; it disappears from active list and appears in archived list
    h.historyDb.updateConversation(createdIds[0], { isArchived: true });
    const activeList = h.historyDb.listConversations({ userId: h.memberA.id, archived: false });
    const archivedList = h.historyDb.listConversations({ userId: h.memberA.id, archived: true });
    assert.ok(!activeList.conversations.some((c) => c.id === createdIds[0]));
    assert.ok(archivedList.conversations.some((c) => c.id === createdIds[0]));

    // Path traversal rejection on confined attachments
    assert.equal(h.historyDb.resolveConfinedAttachmentPath('../secret.txt'), null);
    assert.equal(h.historyDb.resolveConfinedAttachmentPath('../../etc/passwd'), null);
    assert.equal(h.historyDb.resolveConfinedAttachmentPath(''), null);

    // Attachment saved cleanly and removed on permanent delete
    const att = h.historyDb.saveAttachmentBuffer({
      conversationId: createdIds[1],
      fileName: '../../evil_name.png',
      fileType: 'image/png',
      buffer: Buffer.from('png-bytes'),
    });
    assert.ok(att.available);
    const resolvedAtt = h.historyDb.resolveConfinedAttachmentPath(att.storageReference.slice(6));
    assert.ok(resolvedAtt && fs.existsSync(resolvedAtt));

    h.historyDb.deleteConversation(createdIds[1]);
    assert.ok(resolvedAtt && !fs.existsSync(resolvedAtt));
  } finally {
    h.cleanup();
  }
});

test('History DB: search (with LIKE escaping) and pagination across >100 conversations & >100 messages', () => {
  const h = createHarness();
  try {
    // 105 conversations
    for (let i = 0; i < 105; i++) {
      const c = h.historyDb.createConversation({
        userId: h.memberA.id,
        module: i % 2 === 0 ? 'ai_chat' : 'coding_studio',
        title: i === 42 ? 'Special 100%_Match Alpha' : `Session #${i}`,
        lastMessageAt: new Date(Date.now() - i * 1000).toISOString(),
      });
      if (i === 42) {
        h.historyDb.upsertMessage({
          conversationId: c.id,
          role: 'user',
          content: 'NeedleInHaystackToken99 for search test',
        });
      }
    }

    const page1 = h.historyDb.listConversations({ userId: h.memberA.id, limit: 40, offset: 0 });
    const page2 = h.historyDb.listConversations({ userId: h.memberA.id, limit: 40, offset: 40 });
    const page3 = h.historyDb.listConversations({ userId: h.memberA.id, limit: 40, offset: 80 });
    assert.equal(page1.total, 105);
    assert.equal(page1.conversations.length, 40);
    assert.equal(page2.conversations.length, 40);
    assert.equal(page3.conversations.length, 25);

    // Search by message content
    const byMsg = h.historyDb.listConversations({
      userId: h.memberA.id,
      q: 'NeedleInHaystackToken99',
    });
    assert.equal(byMsg.total, 1);
    assert.equal(byMsg.conversations[0].title, 'Special 100%_Match Alpha');

    // LIKE wildcard characters (% and _) must be treated literally, not match all 105
    const literalPercent = h.historyDb.listConversations({
      userId: h.memberA.id,
      q: '100%_Match',
    });
    assert.equal(literalPercent.total, 1);

    // >100 messages pagination
    const bigConv = h.historyDb.createConversation({
      userId: h.memberA.id,
      module: 'ai_chat',
      title: 'Long Thread Pagination Test',
    });
    for (let m = 1; m <= 110; m++) {
      h.historyDb.upsertMessage({
        conversationId: bigConv.id,
        role: m % 2 === 1 ? 'user' : 'assistant',
        content: `Turn message #${m}`,
      });
    }
    const latestSlice = h.historyDb.getMessages(bigConv.id, { limit: 40 });
    assert.equal(latestSlice.totalMessages, 110);
    assert.equal(latestSlice.messages.length, 40);
    assert.equal(latestSlice.hasMoreMessages, true);
    assert.equal(latestSlice.messages[0].seq, 71);
    assert.equal(latestSlice.messages[39].seq, 110);

    const olderSlice = h.historyDb.getMessages(bigConv.id, {
      limit: 40,
      beforeSeq: latestSlice.oldestLoadedSeq,
    });
    assert.equal(olderSlice.messages.length, 40);
    assert.equal(olderSlice.messages[0].seq, 31);
    assert.equal(olderSlice.messages[39].seq, 70);
    assert.equal(olderSlice.hasMoreMessages, true);
  } finally {
    h.cleanup();
  }
});

test('History HTTP API: RBAC user isolation, Admin team access, attachment download auth, and project availability', async () => {
  const h = createHarness();
  try {
    // Member A creates a coding conversation on an existing project and another on a missing project
    const convExisting = h.historyDb.createConversation({
      userId: h.memberA.id,
      userName: h.memberA.name,
      module: 'coding_studio',
      title: 'Member A Secret Code',
      projectId: 'proj-existing-1',
      projectName: 'Existing Coding Project',
    });
    const attA = h.historyDb.saveAttachmentBuffer({
      conversationId: convExisting.id,
      fileName: 'secret-plan.txt',
      fileType: 'text/plain',
      buffer: Buffer.from('confidential-member-a-data'),
    });

    const convMissingProj = h.historyDb.createConversation({
      userId: h.memberA.id,
      userName: h.memberA.name,
      module: 'coding_studio',
      title: 'Deleted Project Thread',
      projectId: 'proj-deleted-999',
      projectName: 'Removed Project',
    });

    // Unauthenticated request -> 401
    const unauthRes = await fetch(`${h.baseUrl}/api/history/conversations`);
    assert.equal(unauthRes.status, 401);

    // Member B cannot read Member A's conversation -> 403
    const bGetRes = await fetch(`${h.baseUrl}/api/history/conversations/${convExisting.id}`, {
      headers: { Authorization: `Bearer ${h.tokenB}` },
    });
    assert.equal(bGetRes.status, 403);

    // Member B cannot modify or delete Member A's conversation -> 403
    const bPatchRes = await fetch(`${h.baseUrl}/api/history/conversations/${convExisting.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${h.tokenB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title: 'Hacked Title' }),
    });
    assert.equal(bPatchRes.status, 403);

    const bDeleteRes = await fetch(`${h.baseUrl}/api/history/conversations/${convExisting.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${h.tokenB}` },
    });
    assert.equal(bDeleteRes.status, 403);

    // Member B cannot download Member A's attachment -> 403
    const bAttRes = await fetch(`${h.baseUrl}/api/history/attachments/${attA.id}/download`, {
      headers: { Authorization: `Bearer ${h.tokenB}` },
    });
    assert.equal(bAttRes.status, 403);

    // Team Member cannot request scope=team -> 403
    const bTeamRes = await fetch(`${h.baseUrl}/api/history/conversations?scope=team`, {
      headers: { Authorization: `Bearer ${h.tokenB}` },
    });
    assert.equal(bTeamRes.status, 403);

    // Member A can access own attachment & existing project reports projectAvailable: true
    const aGetRes = await fetch(`${h.baseUrl}/api/history/conversations/${convExisting.id}`, {
      headers: { Authorization: `Bearer ${h.tokenA}` },
    });
    assert.equal(aGetRes.status, 200);
    const aDetail = (await aGetRes.json()) as { projectAvailable: boolean };
    assert.equal(aDetail.projectAvailable, true);

    const aAttRes = await fetch(`${h.baseUrl}/api/history/attachments/${attA.id}/download`, {
      headers: { Authorization: `Bearer ${h.tokenA}` },
    });
    assert.equal(aAttRes.status, 200);
    assert.equal(await aAttRes.text(), 'confidential-member-a-data');

    // Missing project reports projectAvailable: false honestly
    const missingProjRes = await fetch(`${h.baseUrl}/api/history/conversations/${convMissingProj.id}`, {
      headers: { Authorization: `Bearer ${h.tokenA}` },
    });
    assert.equal(missingProjRes.status, 200);
    const missingDetail = (await missingProjRes.json()) as { projectAvailable: boolean };
    assert.equal(missingDetail.projectAvailable, false);

    // Admin can view team scope
    const adminTeamRes = await fetch(`${h.baseUrl}/api/history/conversations?scope=team`, {
      headers: { Authorization: `Bearer ${h.tokenAdmin}` },
    });
    assert.equal(adminTeamRes.status, 200);
    const adminList = (await adminTeamRes.json()) as { total: number };
    assert.ok(adminList.total >= 2);
  } finally {
    h.cleanup();
  }
});
