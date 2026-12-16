import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { jsPDF } from 'jspdf';
import type {
  KnowledgeCollection,
  KnowledgeDocument,
  MemoryCategory,
  ProjectMemoryEntry,
} from '../../src/lib/agentTypes.ts';
import type { AgentWorkforceDatabase } from './db.ts';

export class ProjectAccessDeniedError extends Error {
  readonly statusCode = 403;
  constructor(message: string) {
    super(message);
    this.name = 'ProjectAccessDeniedError';
  }
}

export class PathTraversalError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'PathTraversalError';
  }
}

export class AgentMemoryService {
  constructor(private readonly db: AgentWorkforceDatabase) {}

  assertProjectAccess(projectId: string, userId: string, userName = 'Member', isAdmin = false) {
    if (isAdmin) {
      const proj = this.db.db.prepare('SELECT id FROM project_workspaces WHERE id = ?').get(projectId);
      if (!proj) throw new ProjectAccessDeniedError(`Project "${projectId}" does not exist.`);
      return;
    }
    const ok = this.db.ensureMemberAccess(projectId, userId, userName);
    if (!ok) {
      throw new ProjectAccessDeniedError(
        `Access denied: user does not have membership in project "${projectId}". Cross-project access is strictly isolated.`
      );
    }
  }

  /**
   * Resolves a filename strictly inside a specific project's confined directory.
   */
  resolveProjectFilePath(projectId: string, unsafeFilename: string): string {
    const projectDir = path.resolve(this.db.workspaceRoot, projectId);
    fs.mkdirSync(projectDir, { recursive: true });
    const baseName = path.basename(unsafeFilename).replace(/[^\w.\-() ]+/g, '_').slice(0, 140) || 'file.txt';
    const resolved = path.resolve(projectDir, baseName);
    if (!resolved.startsWith(projectDir + path.sep)) {
      throw new PathTraversalError('Invalid file path: escaped project workspace boundary.');
    }
    return resolved;
  }

  listMemory(projectId: string, category?: MemoryCategory): ProjectMemoryEntry[] {
    return this.db.listProjectMemory(projectId, category);
  }

  saveMemory(input: {
    id?: string;
    projectId: string;
    category: MemoryCategory;
    title: string;
    content: string;
    metadata?: Record<string, unknown>;
    createdBy: string;
  }): ProjectMemoryEntry {
    return this.db.upsertProjectMemory(input);
  }

  deleteMemory(projectId: string, memoryId: string): boolean {
    return this.db.deleteProjectMemory(projectId, memoryId);
  }

  /**
   * Builds a strictly project-isolated memory + knowledge context snippet for agent prompts.
   */
  buildProjectContextPrompt(projectId: string, queryHint?: string): string {
    const memories = this.db.listProjectMemory(projectId).slice(0, 14);
    const docs = this.db.listKnowledgeDocuments(projectId).slice(0, 10);

    const sections: string[] = [];
    if (memories.length > 0) {
      sections.push(
        `Project Memory (${memories.length} entries):\n` +
          memories
            .map((m) => `- [${m.category}] ${m.title}: ${m.content.slice(0, 500)}`)
            .join('\n')
      );
    }
    if (docs.length > 0) {
      const q = (queryHint || '').toLowerCase();
      const sorted = [...docs].sort((a, b) => {
        if (!q) return 0;
        const aHit = a.filename.toLowerCase().includes(q) || a.extractedText.toLowerCase().includes(q) ? 1 : 0;
        const bHit = b.filename.toLowerCase().includes(q) || b.extractedText.toLowerCase().includes(q) ? 1 : 0;
        return bHit - aHit;
      });
      sections.push(
        `Project Knowledge Files (${docs.length} files):\n` +
          sorted
            .slice(0, 5)
            .map(
              (d) =>
                `- File "${d.filename}" (id=${d.id}, ${d.sizeBytes} bytes): ${d.extractedText.slice(0, 600).replace(/\s+/g, ' ')}`
            )
            .join('\n')
      );
    }
    return sections.join('\n\n');
  }

  listCollections(projectId: string): KnowledgeCollection[] {
    return this.db.listKnowledgeCollections(projectId);
  }

  createCollection(projectId: string, name: string, description: string, createdBy: string): KnowledgeCollection {
    return this.db.createKnowledgeCollection(projectId, name, description, createdBy);
  }

  uploadFile(input: {
    projectId: string;
    collectionId?: string;
    filename: string;
    mimeType: string;
    contentTextOrBase64: string;
    isBase64?: boolean;
    createdBy: string;
  }): KnowledgeDocument {
    const collections = this.db.listKnowledgeCollections(input.projectId);
    const targetCollectionId =
      input.collectionId && collections.some((c) => c.id === input.collectionId)
        ? input.collectionId
        : collections[0]?.id ||
          this.db.createKnowledgeCollection(
            input.projectId,
            'Default Knowledge Base',
            'Auto-created project file collection.',
            input.createdBy
          ).id;

    const safeFilePath = this.resolveProjectFilePath(input.projectId, input.filename);
    const uniquePath = fs.existsSync(safeFilePath)
      ? this.resolveProjectFilePath(
          input.projectId,
          `${crypto.randomUUID().slice(0, 6)}_${path.basename(safeFilePath)}`
        )
      : safeFilePath;

    const buf = input.isBase64
      ? Buffer.from(input.contentTextOrBase64, 'base64')
      : Buffer.from(input.contentTextOrBase64, 'utf-8');

    fs.writeFileSync(uniquePath, buf);

    const ext = path.extname(input.filename).toLowerCase();
    let extractedText = '';
    if (
      !input.isBase64 ||
      ['.txt', '.md', '.csv', '.json', '.ts', '.tsx', '.js', '.html', '.css', '.sql', '.log', '.xml', '.yml', '.yaml'].includes(ext) ||
      input.mimeType.startsWith('text/') ||
      input.mimeType === 'application/json'
    ) {
      extractedText = buf.toString('utf-8').slice(0, 200_000);
    } else if (ext === '.pdf' || input.mimeType === 'application/pdf') {
      // Extract readable ASCII/UTF-8 text strings cleanly without fake parsing
      const rawAscii = buf
        .toString('latin1')
        .replace(/[^\x20-\x7E\n\r]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      extractedText = rawAscii
        ? `[Extracted readable PDF strings — binary layout omitted]\n${rawAscii.slice(0, 30_000)}`
        : '[Binary PDF uploaded — no plain-text stream extracted]';
    } else {
      extractedText = `[Binary file stored (${input.mimeType || ext}). Direct binary parser not configured for ${ext || 'this format'}.]`;
    }

    const chunkCount = Math.max(1, Math.ceil(extractedText.length / 1000));
    const doc = this.db.addKnowledgeDocument({
      collectionId: targetCollectionId,
      projectId: input.projectId,
      filename: path.basename(uniquePath),
      mimeType: input.mimeType || 'text/plain',
      sizeBytes: buf.length,
      filePath: uniquePath,
      extractedText,
      chunkCount,
      status: extractedText.startsWith('[Binary file') ? 'stored' : 'indexed',
      createdBy: input.createdBy,
    });

    return doc;
  }

  exportDeliverableFile(input: {
    projectId: string;
    filename: string;
    format: 'md' | 'txt' | 'csv' | 'json' | 'pdf';
    content: string;
    createdBy: string;
  }): KnowledgeDocument {
    const cleanBase = input.filename.replace(/\.(md|txt|csv|json|pdf)$/i, '').slice(0, 90) || 'deliverable';
    const targetName = `${cleanBase}.${input.format}`;
    const collections = this.db.listKnowledgeCollections(input.projectId);
    const collectionId =
      collections[0]?.id ||
      this.db.createKnowledgeCollection(
        input.projectId,
        'Generated Deliverables',
        'Deliverables generated by OSBD Agents.',
        input.createdBy
      ).id;

    const targetPath = this.resolveProjectFilePath(input.projectId, targetName);

    if (input.format === 'pdf') {
      const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
      const lines = pdf.splitTextToSize(input.content, 515) as string[];
      let y = 48;
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(10.5);
      for (const line of lines) {
        if (y > 780) {
          pdf.addPage();
          y = 48;
        }
        pdf.text(line, 40, y);
        y += 14;
      }
      const arrayBuf = pdf.output('arraybuffer');
      const buf = Buffer.from(arrayBuf);
      fs.writeFileSync(targetPath, buf);
      return this.db.addKnowledgeDocument({
        collectionId,
        projectId: input.projectId,
        filename: path.basename(targetPath),
        mimeType: 'application/pdf',
        sizeBytes: buf.length,
        filePath: targetPath,
        extractedText: input.content.slice(0, 120_000),
        chunkCount: Math.max(1, Math.ceil(input.content.length / 1000)),
        status: 'indexed',
        createdBy: input.createdBy,
      });
    }

    const buf = Buffer.from(input.content, 'utf-8');
    fs.writeFileSync(targetPath, buf);
    const mimeMap: Record<string, string> = {
      md: 'text/markdown',
      txt: 'text/plain',
      csv: 'text/csv',
      json: 'application/json',
    };
    return this.db.addKnowledgeDocument({
      collectionId,
      projectId: input.projectId,
      filename: path.basename(targetPath),
      mimeType: mimeMap[input.format] || 'text/plain',
      sizeBytes: buf.length,
      filePath: targetPath,
      extractedText: input.content.slice(0, 120_000),
      chunkCount: Math.max(1, Math.ceil(input.content.length / 1000)),
      status: 'indexed',
      createdBy: input.createdBy,
    });
  }

  searchProjectKnowledge(
    projectId: string,
    query: string
  ): {
    memories: ProjectMemoryEntry[];
    documents: Array<{ id: string; filename: string; excerpt: string; score: number }>;
  } {
    const terms = query
      .toLowerCase()
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2);

    const allMem = this.db.listProjectMemory(projectId);
    const matchedMem =
      terms.length === 0
        ? allMem.slice(0, 10)
        : allMem.filter((m) => {
            const hay = `${m.title} ${m.content} ${m.category}`.toLowerCase();
            return terms.some((t) => hay.includes(t));
          });

    const allDocs = this.db.listKnowledgeDocuments(projectId);
    const matchedDocs = allDocs
      .map((d) => {
        const hay = `${d.filename} ${d.extractedText}`.toLowerCase();
        const score = terms.length === 0 ? 1 : terms.reduce((acc, t) => acc + (hay.includes(t) ? 1 : 0), 0);
        const firstTerm = terms.find((t) => hay.includes(t));
        const pos = firstTerm ? hay.indexOf(firstTerm) : 0;
        const start = Math.max(0, pos - 80);
        const excerpt = d.extractedText.slice(start, start + 360).replace(/\s+/g, ' ').trim();
        return { id: d.id, filename: d.filename, excerpt, score };
      })
      .filter((d) => d.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 10);

    return { memories: matchedMem.slice(0, 12), documents: matchedDocs };
  }

  readDocumentFileBuffer(projectId: string, documentId: string): { doc: KnowledgeDocument; buffer: Buffer } | null {
    const doc = this.db.getKnowledgeDocument(projectId, documentId);
    if (!doc) return null;
    const projectDir = path.resolve(this.db.workspaceRoot, projectId);
    const resolved = path.resolve(doc.filePath);
    if (!resolved.startsWith(projectDir + path.sep) || !fs.existsSync(resolved)) {
      return null;
    }
    return { doc, buffer: fs.readFileSync(resolved) };
  }

  deleteDocument(projectId: string, documentId: string): boolean {
    const doc = this.db.getKnowledgeDocument(projectId, documentId);
    if (!doc) return false;
    const projectDir = path.resolve(this.db.workspaceRoot, projectId);
    const resolved = path.resolve(doc.filePath);
    if (resolved.startsWith(projectDir + path.sep) && fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
    return this.db.deleteKnowledgeDocument(projectId, documentId);
  }
}
