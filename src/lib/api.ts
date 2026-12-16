// In-memory Bearer token store (never persisted to localStorage or sessionStorage)
let authToken: string | null = null;
let unauthorizedHandler: (() => Promise<boolean>) | null = null;
let inflightRefresh: Promise<boolean> | null = null;

export function setAuthToken(token: string | null) {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function setUnauthorizedHandler(handler: (() => Promise<boolean>) | null) {
  unauthorizedHandler = handler;
}

async function tryRecoverSession(): Promise<boolean> {
  if (!unauthorizedHandler) return false;
  if (!inflightRefresh) {
    inflightRefresh = unauthorizedHandler().finally(() => {
      inflightRefresh = null;
    });
  }
  return inflightRefresh;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    signal?: AbortSignal;
    _retried?: boolean;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  const res = await fetch(path, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });

  if (
    res.status === 401 &&
    !options._retried &&
    !path.startsWith('/api/auth/') &&
    !path.startsWith('/api/health')
  ) {
    const recovered = await tryRecoverSession();
    if (recovered) {
      return apiRequest<T>(path, { ...options, _retried: true });
    }
  }

  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text || `Request failed (${res.status})` };
  }

  if (!res.ok) {
    const errMsg =
      (data as { error?: string; message?: string })?.error ||
      (data as { message?: string })?.message ||
      `Request failed with status ${res.status}`;
    throw new Error(errMsg);
  }

  return data as T;
}

export async function fetchAuthorizedBlobUrl(
  url: string,
  retried = false
): Promise<string> {
  const headers: Record<string, string> = {};
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }
  const res = await fetch(url, { headers });
  if (res.status === 401 && !retried) {
    const recovered = await tryRecoverSession();
    if (recovered) return fetchAuthorizedBlobUrl(url, true);
  }
  if (!res.ok) {
    throw new Error(`Unable to fetch attachment (${res.status}).`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function downloadAuthorizedFile(
  url: string,
  filename: string
): Promise<void> {
  const objectUrl = await fetchAuthorizedBlobUrl(url);
  try {
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  }
}

export async function streamChatRequest(
  payload: {
    conversationId?: string;
    prompt: string;
    model: string;
    userMessageId?: string;
    attachments?: Array<{
      name: string;
      mimeType: string;
      data: string;
      isText: boolean;
      size: number;
    }>;
  },
  callbacks: {
    onMeta?: (data: {
      conversationId: string;
      model: string;
      title?: string;
      userMessageId?: string;
      assistantMessageId?: string;
    }) => void;
    onDelta: (text: string) => void;
    onDone?: (data: {
      conversationId: string;
      message: { id: string; content: string; model?: string; createdAt: string; tokensUsed?: number };
      usage: { inputTokens: number; outputTokens: number; cost: number; latencyMs: number };
    }) => void;
    onError: (message: string) => void;
  },
  signal?: AbortSignal,
  retried = false
): Promise<void> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  const res = await fetch('/api/chat/stream', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal,
  });

  if (res.status === 401 && !retried) {
    const recovered = await tryRecoverSession();
    if (recovered) {
      return streamChatRequest(payload, callbacks, signal, true);
    }
  }

  if (!res.ok || !res.body) {
    let errText = `Stream error (${res.status})`;
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) errText = json.error;
    } catch {
      // ignore
    }
    callbacks.onError(errText);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finishedCleanly = false;

  const processFrame = (frame: string) => {
    let eventType = 'message';
    let dataLine = '';
    for (const rawLine of frame.split(/\r?\n/)) {
      const line = rawLine.trimEnd();
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventType = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLine += line.slice(5).trim();
      }
    }
    if (!dataLine) return;
    try {
      const parsed = JSON.parse(dataLine);
      if (eventType === 'meta' && callbacks.onMeta) {
        callbacks.onMeta(parsed);
      } else if (eventType === 'delta' && parsed.text) {
        callbacks.onDelta(parsed.text);
      } else if (eventType === 'done') {
        finishedCleanly = true;
        if (callbacks.onDone) callbacks.onDone(parsed);
      } else if (eventType === 'error') {
        finishedCleanly = true;
        callbacks.onError(parsed.message || 'Streaming error occurred.');
      }
    } catch {
      // Ignore malformed frame
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() || '';

    for (const frame of frames) {
      processFrame(frame);
    }
  }

  if (buffer.trim()) {
    processFrame(buffer);
  }

  if (!finishedCleanly && !signal?.aborted) {
    callbacks.onError('Response stream ended unexpectedly. Please tap Retry.');
  }
}

export function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const diffSec = Math.max(0, Math.floor(diffMs / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hour${diffHr > 1 ? 's' : ''} ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay} day${diffDay > 1 ? 's' : ''} ago`;
}

export function formatCompactNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}
