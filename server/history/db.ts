import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import type {
  HistoryAttachmentRecord,
  HistoryConversationRecord,
  HistoryConversationStatus,
  HistoryMessageRecord,
  HistoryMessageRole,
  HistoryMessageStatus,
  HistoryMessageType,
  HistoryModule,
  HistoryTaskReferenceRecord,
} from '../../src/lib/historyTypes.ts';
import { agentDb } from '../agents/db.ts';

const DEFAULT_ATTACHMENT_ROOT = path.resolve(process.cwd(), 'data', 'history-attachments');

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function generateConciseTitle(
  rawText: string,
  module: HistoryModule,
  contextHint?: string | null
): string {
  const cleaned = String(rawText || '')
    .replace(/\[Attached project files:[^\]]*\]/gi, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const stripped = cleaned
    .replace(
      /^(please|can you|could you|would you|help me|i want to|i need to|let's|make|create|build|write|generate|explain|analyze|check|fix|debug)\s+(a|an|the|me|this|that|for me)?\s*/i,
      ''
    )
    .replace(/^[:"'`\-–—.,!?]+|[:"'`\-–—.,!?]+$/g, '')
    .trim();

  const candidate = stripped || cleaned;

  if (!candidate) {
    if (contextHint?.trim()) return contextHint.trim().slice(0, 56);
    const fallbacks: Record<HistoryModule, string> = {
      ai_chat: 'Workspace Conversation',
      agent_mode: 'Agent Task Execution',
      coding_studio: 'Coding Studio Session',
      image_studio: 'Visual Analysis Session',
      video_studio: 'Video Studio Session',
      quotex_lab: 'Quotex Research Study',
    };
    return fallbacks[module];
  }

  // Split words and keep concise up to ~7 words and max 56 chars
  const words = candidate.split(' ').filter(Boolean);
  let title = '';
  for (const w of words.slice(0, 8)) {
    const next = title ? `${title} ${w}` : w;
    if (next.length > 54) break;
    title = next;
  }
  if (!title) {
    title = candidate.slice(0, 54);
  }

  // Capitalize first character (safe for ASCII and Unicode)
  const finalTitle = title.charAt(0).toUpperCase() + title.slice(1);
  if (/^new chat$/i.test(finalTitle)) {
    return contextHint?.trim() ? contextHint.trim().slice(0, 56) : 'Workspace Discussion';
  }
  return finalTitle;
}

export class HistoryDatabase {
  readonly db: Database.Database;
  readonly attachmentRoot: string;

  constructor(db: Database.Database, attachmentRoot: string = DEFAULT_ATTACHMENT_ROOT) {
    this.db = db;
    this.attachmentRoot = path.resolve(attachmentRoot);
    fs.mkdirSync(this.attachmentRoot, { recursive: true });
    this.initSchema();
  }

  private initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL,
        module TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_message_at TEXT NOT NULL,
        is_pinned INTEGER NOT NULL DEFAULT 0,
        is_archived INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active',
        project_id TEXT,
        project_name TEXT,
        model TEXT,
        title_edited INTEGER NOT NULL DEFAULT 0,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      );

      CREATE TABLE IF NOT EXISTS conversation_messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        message_type TEXT NOT NULL DEFAULT 'text',
        created_at TEXT NOT NULL,
        model TEXT,
        metadata TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'completed',
        seq INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS conversation_attachments (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        message_id TEXT REFERENCES conversation_messages(id) ON DELETE CASCADE,
        file_name TEXT NOT NULL,
        file_type TEXT NOT NULL,
        storage_reference TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS conversation_task_references (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        task_id TEXT NOT NULL,
        module TEXT NOT NULL,
        project_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_hist_conv_user_list
        ON conversations(user_id, is_archived, is_pinned DESC, last_message_at DESC);
      CREATE INDEX IF NOT EXISTS idx_hist_conv_all_list
        ON conversations(is_archived, is_pinned DESC, last_message_at DESC);
      CREATE INDEX IF NOT EXISTS idx_hist_conv_module
        ON conversations(module, is_archived, last_message_at DESC);
      CREATE INDEX IF NOT EXISTS idx_hist_conv_title
        ON conversations(title);
      CREATE INDEX IF NOT EXISTS idx_hist_msg_conv_seq
        ON conversation_messages(conversation_id, seq ASC, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_hist_att_conv
        ON conversation_attachments(conversation_id, message_id);
      CREATE INDEX IF NOT EXISTS idx_hist_task_ref_conv
        ON conversation_task_references(conversation_id, task_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_hist_task_ref_unique
        ON conversation_task_references(conversation_id, task_id, module);
    `);
  }

  private mapConversationRow(r: Record<string, unknown>): HistoryConversationRecord {
    return {
      id: String(r.id),
      userId: String(r.user_id),
      userName: r.user_name ? String(r.user_name) : undefined,
      title: String(r.title),
      module: String(r.module) as HistoryModule,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      lastMessageAt: String(r.last_message_at),
      isPinned: Boolean(r.is_pinned),
      isArchived: Boolean(r.is_archived),
      status: String(r.status) as HistoryConversationStatus,
      projectId: r.project_id ? String(r.project_id) : null,
      projectName: r.project_name ? String(r.project_name) : null,
      model: r.model ? String(r.model) : null,
      titleEdited: Boolean(r.title_edited),
      metadata: safeParseJson<Record<string, unknown>>(String(r.metadata_json || '{}'), {}),
      messageCount: typeof r.message_count === 'number' ? r.message_count : undefined,
      lastMessagePreview:
        typeof r.last_message_preview === 'string' ? r.last_message_preview : undefined,
    };
  }

  private mapMessageRow(r: Record<string, unknown>): HistoryMessageRecord {
    return {
      id: String(r.id),
      conversationId: String(r.conversation_id),
      role: String(r.role) as HistoryMessageRole,
      content: String(r.content),
      messageType: String(r.message_type) as HistoryMessageType,
      createdAt: String(r.created_at),
      model: r.model ? String(r.model) : null,
      metadata: safeParseJson<Record<string, unknown>>(String(r.metadata || '{}'), {}),
      status: String(r.status) as HistoryMessageStatus,
      seq: Number(r.seq || 0),
    };
  }

  private mapAttachmentRow(r: Record<string, unknown>): HistoryAttachmentRecord {
    const storageReference = String(r.storage_reference);
    return {
      id: String(r.id),
      conversationId: String(r.conversation_id),
      messageId: r.message_id ? String(r.message_id) : null,
      fileName: String(r.file_name),
      fileType: String(r.file_type),
      storageReference,
      sizeBytes: Number(r.size_bytes || 0),
      createdAt: String(r.created_at),
      available: this.checkStorageRefAvailable(storageReference),
    };
  }

  private checkStorageRefAvailable(ref: string): boolean {
    if (ref.startsWith('local:')) {
      const resolved = this.resolveConfinedAttachmentPath(ref.slice(6));
      return Boolean(resolved && fs.existsSync(resolved));
    }
    if (ref.startsWith('kdoc:')) {
      const parts = ref.split(':');
      if (parts.length !== 3) return false;
      const doc = this.db
        .prepare('SELECT file_path FROM knowledge_documents WHERE id = ? AND project_id = ?')
        .get(parts[2], parts[1]) as { file_path?: string } | undefined;
      return Boolean(doc?.file_path && fs.existsSync(doc.file_path));
    }
    return false;
  }

  resolveConfinedAttachmentPath(relPath: string): string | null {
    const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleanRel || cleanRel.includes('..')) return null;
    const resolved = path.resolve(this.attachmentRoot, cleanRel);
    if (!resolved.startsWith(this.attachmentRoot + path.sep)) {
      return null;
    }
    return resolved;
  }

  createConversation(input: {
    id?: string;
    userId: string;
    userName?: string;
    title?: string;
    firstPromptForTitle?: string;
    module: HistoryModule;
    status?: HistoryConversationStatus;
    projectId?: string | null;
    projectName?: string | null;
    model?: string | null;
    isPinned?: boolean;
    isArchived?: boolean;
    titleEdited?: boolean;
    metadata?: Record<string, unknown>;
    createdAt?: string;
    updatedAt?: string;
    lastMessageAt?: string;
  }): HistoryConversationRecord {
    const id =
      input.id ||
      `hconv-${input.module.slice(0, 4)}-${crypto.randomUUID().slice(0, 8)}`;
    const now = input.createdAt || new Date().toISOString();
    const updatedAt = input.updatedAt || now;
    const lastMessageAt = input.lastMessageAt || updatedAt;
    const title =
      input.title?.trim() ||
      generateConciseTitle(input.firstPromptForTitle || '', input.module, input.projectName);

    this.db
      .prepare(
        `INSERT OR IGNORE INTO conversations (
          id, user_id, user_name, title, module, created_at, updated_at, last_message_at,
          is_pinned, is_archived, status, project_id, project_name, model, title_edited, metadata_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.userId,
        input.userName || '',
        title.slice(0, 140),
        input.module,
        now,
        updatedAt,
        lastMessageAt,
        input.isPinned ? 1 : 0,
        input.isArchived ? 1 : 0,
        input.status || 'active',
        input.projectId || null,
        input.projectName || null,
        input.model || null,
        input.titleEdited ? 1 : 0,
        JSON.stringify(input.metadata || {})
      );

    return this.getConversation(id)!;
  }

  getConversation(id: string): HistoryConversationRecord | null {
    const r = this.db
      .prepare(
        `SELECT c.*,
          (SELECT COUNT(*) FROM conversation_messages m WHERE m.conversation_id = c.id) as message_count,
          (SELECT SUBSTR(m.content, 1, 160) FROM conversation_messages m WHERE m.conversation_id = c.id ORDER BY m.seq DESC, m.created_at DESC LIMIT 1) as last_message_preview
         FROM conversations c WHERE c.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return r ? this.mapConversationRow(r) : null;
  }

  listConversations(opts: {
    userId?: string;
    includeAllUsers?: boolean;
    module?: HistoryModule | 'all';
    archived?: boolean;
    pinnedOnly?: boolean;
    q?: string;
    limit?: number;
    offset?: number;
  }): {
    conversations: HistoryConversationRecord[];
    total: number;
    countsByModule: Record<string, number>;
  } {
    const where: string[] = [];
    const params: unknown[] = [];

    if (!opts.includeAllUsers && opts.userId) {
      where.push('c.user_id = ?');
      params.push(opts.userId);
    }

    if (typeof opts.archived === 'boolean') {
      where.push('c.is_archived = ?');
      params.push(opts.archived ? 1 : 0);
    }

    if (opts.pinnedOnly) {
      where.push('c.is_pinned = 1');
    }

    // Build module counts BEFORE applying module filter (so filter pills keep accurate counts!)
    const baseWhereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countQuery = opts.q?.trim()
      ? `${baseWhereSql ? baseWhereSql + ' AND' : 'WHERE'} (
          LOWER(c.title) LIKE ? ESCAPE '\\'
          OR LOWER(COALESCE(c.project_name, '')) LIKE ? ESCAPE '\\'
          OR LOWER(c.module) LIKE ? ESCAPE '\\'
          OR EXISTS (
            SELECT 1 FROM conversation_messages cm
            WHERE cm.conversation_id = c.id
              AND LOWER(cm.content) LIKE ? ESCAPE '\\'
          )
        )`
      : baseWhereSql;

    const searchParams: unknown[] = [...params];
    if (opts.q?.trim()) {
      const escaped = opts.q.trim().toLowerCase().replace(/[\\%_]/g, '\\$&');
      const likeVal = `%${escaped}%`;
      searchParams.push(likeVal, likeVal, likeVal, likeVal);
    }

    const moduleRows = this.db
      .prepare(`SELECT c.module, COUNT(*) as cnt FROM conversations c ${countQuery} GROUP BY c.module`)
      .all(...searchParams) as Array<{ module: string; cnt: number }>;

    const countsByModule: Record<string, number> = { all: 0 };
    for (const mr of moduleRows) {
      countsByModule[mr.module] = Number(mr.cnt || 0);
      countsByModule.all += Number(mr.cnt || 0);
    }

    // Now apply optional module filter
    const listWhereSql =
      opts.module && opts.module !== 'all'
        ? `${countQuery ? countQuery + ' AND' : 'WHERE'} c.module = ?`
        : countQuery;
    const listParams =
      opts.module && opts.module !== 'all' ? [...searchParams, opts.module] : [...searchParams];

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) as total FROM conversations c ${listWhereSql}`)
      .get(...listParams) as { total: number };

    const limit = Math.min(100, Math.max(1, opts.limit ?? 25));
    const offset = Math.max(0, opts.offset ?? 0);

    const rows = this.db
      .prepare(
        `SELECT c.*,
          (SELECT COUNT(*) FROM conversation_messages m WHERE m.conversation_id = c.id) as message_count,
          (SELECT SUBSTR(m.content, 1, 140) FROM conversation_messages m WHERE m.conversation_id = c.id ORDER BY m.seq DESC, m.created_at DESC LIMIT 1) as last_message_preview
         FROM conversations c
         ${listWhereSql}
         ORDER BY c.is_pinned DESC, c.last_message_at DESC, c.created_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(...listParams, limit, offset) as Record<string, unknown>[];

    return {
      conversations: rows.map((r) => this.mapConversationRow(r)),
      total: Number(totalRow?.total || 0),
      countsByModule,
    };
  }

  updateConversation(
    id: string,
    patch: Partial<{
      title: string;
      isPinned: boolean;
      isArchived: boolean;
      status: HistoryConversationStatus;
      model: string | null;
      projectId: string | null;
      projectName: string | null;
      titleEdited: boolean;
      metadata: Record<string, unknown>;
    }>
  ): HistoryConversationRecord | null {
    const cur = this.getConversation(id);
    if (!cur) return null;
    const now = new Date().toISOString();
    const nextTitle =
      typeof patch.title === 'string' && patch.title.trim()
        ? patch.title.trim().slice(0, 140)
        : cur.title;
    const nextTitleEdited =
      patch.titleEdited !== undefined
        ? patch.titleEdited
        : typeof patch.title === 'string' && patch.title.trim()
          ? true
          : cur.titleEdited;

    this.db
      .prepare(
        `UPDATE conversations
         SET title = ?, is_pinned = ?, is_archived = ?, status = ?, model = ?,
             project_id = ?, project_name = ?, title_edited = ?, metadata_json = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        nextTitle,
        (patch.isPinned ?? cur.isPinned) ? 1 : 0,
        (patch.isArchived ?? cur.isArchived) ? 1 : 0,
        patch.status ?? cur.status,
        patch.model !== undefined ? patch.model : cur.model,
        patch.projectId !== undefined ? patch.projectId : cur.projectId,
        patch.projectName !== undefined ? patch.projectName : cur.projectName,
        nextTitleEdited ? 1 : 0,
        JSON.stringify(patch.metadata ?? cur.metadata),
        now,
        id
      );

    return this.getConversation(id);
  }

  deleteConversation(id: string): boolean {
    const attachments = this.listAttachmentsForConversation(id);
    const tx = this.db.transaction(() => {
      const res = this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
      return res.changes > 0;
    });
    const deleted = tx();
    if (deleted) {
      // Remove confined attachment files on disk
      for (const att of attachments) {
        if (att.storageReference.startsWith('local:')) {
          const resolved = this.resolveConfinedAttachmentPath(att.storageReference.slice(6));
          if (resolved && fs.existsSync(resolved)) {
            try {
              fs.unlinkSync(resolved);
            } catch {
              // ignore disk unlink error
            }
          }
        }
      }
      const convDir = this.resolveConfinedAttachmentPath(id);
      if (convDir && fs.existsSync(convDir)) {
        try {
          fs.rmSync(convDir, { recursive: true, force: true });
        } catch {
          // ignore
        }
      }
    }
    return deleted;
  }

  upsertMessage(input: {
    id?: string;
    conversationId: string;
    role: HistoryMessageRole;
    content: string;
    messageType?: HistoryMessageType;
    model?: string | null;
    metadata?: Record<string, unknown>;
    status?: HistoryMessageStatus;
    createdAt?: string;
  }): HistoryMessageRecord {
    const msgId = input.id || `hmsg-${crypto.randomUUID().slice(0, 10)}`;
    const now = input.createdAt || new Date().toISOString();

    const tx = this.db.transaction(() => {
      const existing = this.db
        .prepare('SELECT * FROM conversation_messages WHERE id = ? AND conversation_id = ?')
        .get(msgId, input.conversationId) as Record<string, unknown> | undefined;

      if (existing) {
        this.db
          .prepare(
            `UPDATE conversation_messages
             SET content = ?, message_type = ?, model = ?, metadata = ?, status = ?
             WHERE id = ?`
          )
          .run(
            input.content,
            input.messageType || String(existing.message_type),
            input.model !== undefined ? input.model : existing.model,
            JSON.stringify(input.metadata ?? safeParseJson(String(existing.metadata), {})),
            input.status || String(existing.status),
            msgId
          );
      } else {
        const maxRow = this.db
          .prepare('SELECT COALESCE(MAX(seq), 0) as max_seq FROM conversation_messages WHERE conversation_id = ?')
          .get(input.conversationId) as { max_seq: number };
        const nextSeq = Number(maxRow?.max_seq || 0) + 1;

        this.db
          .prepare(
            `INSERT INTO conversation_messages (
              id, conversation_id, role, content, message_type, created_at, model, metadata, status, seq
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            msgId,
            input.conversationId,
            input.role,
            input.content,
            input.messageType || 'text',
            now,
            input.model || null,
            JSON.stringify(input.metadata || {}),
            input.status || 'completed',
            nextSeq
          );
      }

      // If first user message & title was not manually edited and is generic, refine title
      const conv = this.db
        .prepare('SELECT title, title_edited, module, project_name FROM conversations WHERE id = ?')
        .get(input.conversationId) as
        | { title: string; title_edited: number; module: string; project_name: string | null }
        | undefined;

      if (
        conv &&
        !conv.title_edited &&
        input.role === 'user' &&
        (!conv.title || /^(New Chat|Workspace Conversation|Agent Task Execution)$/i.test(conv.title))
      ) {
        const autoTitle = generateConciseTitle(
          input.content,
          conv.module as HistoryModule,
          conv.project_name
        );
        this.db
          .prepare('UPDATE conversations SET title = ?, updated_at = ?, last_message_at = ? WHERE id = ?')
          .run(autoTitle, now, now, input.conversationId);
      } else {
        this.db
          .prepare('UPDATE conversations SET updated_at = ?, last_message_at = ? WHERE id = ?')
          .run(now, now, input.conversationId);
      }
    });

    tx();

    const row = this.db
      .prepare('SELECT * FROM conversation_messages WHERE id = ?')
      .get(msgId) as Record<string, unknown>;
    return this.mapMessageRow(row);
  }

  getMessages(
    conversationId: string,
    opts: { limit?: number; beforeSeq?: number | null } = {}
  ): {
    messages: HistoryMessageRecord[];
    totalMessages: number;
    hasMoreMessages: boolean;
    oldestLoadedSeq: number | null;
  } {
    const totalRow = this.db
      .prepare('SELECT COUNT(*) as c FROM conversation_messages WHERE conversation_id = ?')
      .get(conversationId) as { c: number };
    const totalMessages = Number(totalRow?.c || 0);

    const limit = Math.min(200, Math.max(1, opts.limit ?? 80));

    let rows: Record<string, unknown>[];
    if (typeof opts.beforeSeq === 'number' && opts.beforeSeq > 0) {
      rows = this.db
        .prepare(
          `SELECT * FROM (
             SELECT * FROM conversation_messages
             WHERE conversation_id = ? AND seq < ?
             ORDER BY seq DESC, created_at DESC
             LIMIT ?
           ) ORDER BY seq ASC, created_at ASC`
        )
        .all(conversationId, opts.beforeSeq, limit) as Record<string, unknown>[];
    } else {
      rows = this.db
        .prepare(
          `SELECT * FROM (
             SELECT * FROM conversation_messages
             WHERE conversation_id = ?
             ORDER BY seq DESC, created_at DESC
             LIMIT ?
           ) ORDER BY seq ASC, created_at ASC`
        )
        .all(conversationId, limit) as Record<string, unknown>[];
    }

    const attachments = this.listAttachmentsForConversation(conversationId);
    const attByMsg = new Map<string, HistoryAttachmentRecord[]>();
    for (const att of attachments) {
      if (att.messageId) {
        const list = attByMsg.get(att.messageId) || [];
        list.push(att);
        attByMsg.set(att.messageId, list);
      }
    }

    const messages = rows.map((r) => {
      const m = this.mapMessageRow(r);
      const msgAtts = attByMsg.get(m.id);
      if (msgAtts && msgAtts.length > 0) m.attachments = msgAtts;
      return m;
    });

    const oldestLoadedSeq = messages.length > 0 ? messages[0].seq : null;
    let hasMoreMessages = false;
    if (oldestLoadedSeq !== null) {
      const olderCount = this.db
        .prepare('SELECT COUNT(*) as c FROM conversation_messages WHERE conversation_id = ? AND seq < ?')
        .get(conversationId, oldestLoadedSeq) as { c: number };
      hasMoreMessages = Number(olderCount?.c || 0) > 0;
    }

    return {
      messages,
      totalMessages,
      hasMoreMessages,
      oldestLoadedSeq,
    };
  }

  saveAttachmentBuffer(input: {
    conversationId: string;
    messageId?: string | null;
    fileName: string;
    fileType: string;
    buffer: Buffer;
  }): HistoryAttachmentRecord {
    const safeConvId = input.conversationId.replace(/[^\w.-]/g, '_');
    const convDir = path.resolve(this.attachmentRoot, safeConvId);
    if (!convDir.startsWith(this.attachmentRoot + path.sep)) {
      throw new Error('Invalid attachment conversation directory.');
    }
    fs.mkdirSync(convDir, { recursive: true });

    const baseName =
      path
        .basename(input.fileName || 'attachment.bin')
        .replace(/[^\w.\-() ]+/g, '_')
        .slice(0, 120) || 'attachment.bin';
    const storedName = `${crypto.randomUUID().slice(0, 8)}_${baseName}`;
    const fullPath = path.resolve(convDir, storedName);
    if (!fullPath.startsWith(convDir + path.sep)) {
      throw new Error('Attachment path escapes confined storage root.');
    }

    fs.writeFileSync(fullPath, input.buffer);

    const id = `hatt-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    const relRef = `local:${safeConvId}/${storedName}`;

    this.db
      .prepare(
        `INSERT INTO conversation_attachments (
          id, conversation_id, message_id, file_name, file_type, storage_reference, size_bytes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.conversationId,
        input.messageId || null,
        baseName,
        input.fileType || 'application/octet-stream',
        relRef,
        input.buffer.length,
        now
      );

    return this.getAttachment(id)!;
  }

  registerAttachmentReference(input: {
    conversationId: string;
    messageId?: string | null;
    fileName: string;
    fileType: string;
    storageReference: string;
    sizeBytes?: number;
  }): HistoryAttachmentRecord {
    const id = `hatt-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO conversation_attachments (
          id, conversation_id, message_id, file_name, file_type, storage_reference, size_bytes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.conversationId,
        input.messageId || null,
        input.fileName.slice(0, 140),
        input.fileType || 'application/octet-stream',
        input.storageReference,
        input.sizeBytes || 0,
        now
      );
    return this.getAttachment(id)!;
  }

  getAttachment(id: string): HistoryAttachmentRecord | null {
    const r = this.db
      .prepare('SELECT * FROM conversation_attachments WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return r ? this.mapAttachmentRow(r) : null;
  }

  listAttachmentsForConversation(conversationId: string): HistoryAttachmentRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM conversation_attachments WHERE conversation_id = ? ORDER BY created_at ASC')
      .all(conversationId) as Record<string, unknown>[];
    return rows.map((r) => this.mapAttachmentRow(r));
  }

  readAttachmentFileBuffer(
    attachment: HistoryAttachmentRecord
  ): { buffer: Buffer; mimeType: string; fileName: string } | null {
    if (attachment.storageReference.startsWith('local:')) {
      const resolved = this.resolveConfinedAttachmentPath(attachment.storageReference.slice(6));
      if (!resolved || !fs.existsSync(resolved)) return null;
      return {
        buffer: fs.readFileSync(resolved),
        mimeType: attachment.fileType || 'application/octet-stream',
        fileName: attachment.fileName,
      };
    }

    if (attachment.storageReference.startsWith('kdoc:')) {
      const parts = attachment.storageReference.split(':');
      if (parts.length !== 3) return null;
      const doc = this.db
        .prepare('SELECT * FROM knowledge_documents WHERE id = ? AND project_id = ?')
        .get(parts[2], parts[1]) as Record<string, unknown> | undefined;
      if (!doc || !doc.file_path) return null;
      const filePath = path.resolve(String(doc.file_path));
      if (!fs.existsSync(filePath)) return null;
      return {
        buffer: fs.readFileSync(filePath),
        mimeType: String(doc.mime_type || attachment.fileType || 'application/octet-stream'),
        fileName: String(doc.filename || attachment.fileName),
      };
    }

    return null;
  }

  linkTaskReference(input: {
    conversationId: string;
    taskId: string;
    module: HistoryModule;
    projectId?: string | null;
  }): HistoryTaskReferenceRecord {
    const id = `htref-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO conversation_task_references (
          id, conversation_id, task_id, module, project_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.conversationId, input.taskId, input.module, input.projectId || null, now);

    const row = this.db
      .prepare(
        'SELECT * FROM conversation_task_references WHERE conversation_id = ? AND task_id = ? AND module = ?'
      )
      .get(input.conversationId, input.taskId, input.module) as Record<string, unknown>;

    return {
      id: String(row.id),
      conversationId: String(row.conversation_id),
      taskId: String(row.task_id),
      module: String(row.module) as HistoryModule,
      projectId: row.project_id ? String(row.project_id) : null,
      createdAt: String(row.created_at),
    };
  }

  listTaskReferences(conversationId: string): HistoryTaskReferenceRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM conversation_task_references WHERE conversation_id = ? ORDER BY created_at DESC')
      .all(conversationId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      conversationId: String(r.conversation_id),
      taskId: String(r.task_id),
      module: String(r.module) as HistoryModule,
      projectId: r.project_id ? String(r.project_id) : null,
      createdAt: String(r.created_at),
    }));
  }

  findConversationByTaskId(taskId: string): HistoryConversationRecord | null {
    const row = this.db
      .prepare(
        `SELECT c.*,
          (SELECT COUNT(*) FROM conversation_messages m WHERE m.conversation_id = c.id) as message_count
         FROM conversations c
         INNER JOIN conversation_task_references r ON r.conversation_id = c.id
         WHERE r.task_id = ?
         LIMIT 1`
      )
      .get(taskId) as Record<string, unknown> | undefined;
    return row ? this.mapConversationRow(row) : null;
  }

  mapAgentTaskStatusToConvStatus(status: string): HistoryConversationStatus {
    switch (status) {
      case 'Completed':
        return 'completed';
      case 'Failed':
        return 'failed';
      case 'Pending Approval':
        return 'pending_approval';
      case 'Paused':
        return 'paused';
      case 'Cancelled':
        return 'cancelled';
      case 'Running':
      case 'Planning':
      case 'Queued':
        return 'streaming';
      default:
        return 'active';
    }
  }
}

export const historyDb = new HistoryDatabase(agentDb.db);
