export class ApiError extends Error {
  status: number;
  data: Record<string, any>;
  needsReload: boolean;
  constructor(status: number, message: string, data: Record<string, any> = {}, needsReload = false) {
    const clean = cleanMessage(message);
    super(clean.message || `Request failed (${status}).`);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
    this.needsReload = needsReload || clean.needsReload;
  }
}

const TOKEN_KEY = 'sbs_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

interface ApiOptions {
  method?: string;
  body?: any;
  signal?: AbortSignal;
}

const HTML_HINT = /<(?:!doctype|html|head|body|main|div|style|script|title|p|h[1-6]|button|span|section|meta|link)\b/i;
const RELOAD_MESSAGE = 'Reload the page, then try again.';
// Server, tunnel, and network failures. These are never shown to a user as they are.
const TECHNICAL_HINT = /\bssh:|unexpected packet|tunnel|ECONNREFUSED|ECONNRESET|ECONNABORTED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|getaddrinfo|socket hang up|fetch failed|NetworkError|ERR_CONNECTION|ERR_NAME_NOT_RESOLVED|ERR_FAILED|bad gateway|service unavailable|gateway time-?out|\b(?:502|503|504)\b|TypeError:|ReferenceError:|SyntaxError:|at\s+\S+\s*\(.*:\d+:\d+\)/i;

function isHtmlPage(res: Response, text: string): boolean {
  const type = (res.headers.get('content-type') || '').toLowerCase();
  return type.includes('text/html') || /^\s*<(?:!doctype|html|head|body)\b/i.test(text);
}

function htmlPageError(status: number, html: string): ApiError {
  if (/paused/i.test(html)) {
    return new ApiError(status, `The preview was paused. ${RELOAD_MESSAGE}`, {}, true);
  }
  if (status === 403 || /this preview is private/i.test(html)) {
    return new ApiError(status, 'This preview is locked. Open it from the Freebuff Browser panel and reload.', {}, true);
  }
  return new ApiError(status, `The stage server is not ready. ${RELOAD_MESSAGE}`, {}, true);
}

function plainText(text: string): string {
  const clean = text
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  return clean.length > 180 ? `${clean.slice(0, 177)}...` : clean;
}

// Never show code, markup, or an HTML error page to a user. Any error text that looks
// like a web page becomes one short plain sentence.
export function cleanMessage(raw: unknown): { message: string; needsReload: boolean } {
  const text = typeof raw === 'string' ? raw : raw instanceof Error ? raw.message : '';
  const trimmed = text.trim();
  if (!trimmed) return { message: '', needsReload: false };
  if (TECHNICAL_HINT.test(trimmed)) {
    return { message: `The stage server is not ready. ${RELOAD_MESSAGE}`, needsReload: true };
  }
  if (HTML_HINT.test(trimmed) || /freebuff/i.test(trimmed) || /preview (?:is |was )?paused/i.test(trimmed)) {
    if (/paused/i.test(trimmed)) return { message: `The preview was paused. ${RELOAD_MESSAGE}`, needsReload: true };
    if (/private|locked|403/i.test(trimmed)) return { message: 'This preview is locked. Open it from the Freebuff Browser panel and reload.', needsReload: true };
    return { message: `The stage server is not ready. ${RELOAD_MESSAGE}`, needsReload: true };
  }
  const flat = trimmed.replace(/\s+/g, ' ');
  return { message: flat.length > 180 ? `${flat.slice(0, 177)}...` : flat, needsReload: false };
}

export function cleanErrorMessage(raw: unknown, fallback = 'Something went wrong. Try again.'): string {
  return cleanMessage(raw).message || fallback;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function api<T = any>(path: string, options: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  // A paused or restarting preview answers /api with an HTML page instead of JSON.
  // Retry briefly, then show a short plain message; never show raw HTML.
  let res: Response | null = null;
  let text = '';
  let htmlPage = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      res = await fetch(path, { method: options.method || (body ? 'POST' : 'GET'), headers, body, signal: options.signal });
    } catch (err: any) {
      if (err?.name === 'AbortError') throw err;
      throw new ApiError(0, 'Cannot reach the stage server. Check your connection and try again.');
    }
    text = await res.text();
    htmlPage = isHtmlPage(res, text);
    if (!htmlPage) break;
    if (attempt < 2) await wait(1000);
  }
  if (!res) throw new ApiError(0, 'Cannot reach the stage server. Check your connection and try again.');
  if (htmlPage) throw htmlPageError(res.status, text);

  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: plainText(text) };
    }
  }
  if (!res.ok) {
    const raw = data?.error || '';
    const message = typeof raw === 'string' && raw.trim() ? plainText(raw) || `Request failed (${res.status}).` : `Request failed (${res.status}).`;
    throw new ApiError(res.status, message, data || {});
  }
  return data as T;
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return cleanErrorMessage(err.message);
  if (typeof err === 'string') return cleanErrorMessage(err);
  return 'Something went wrong. Try again.';
}

export function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function timeAgo(iso: string): string {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function countdown(ms: number): string {
  if (ms <= 0) return '0s';
  const total = Math.floor(ms / 1000);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${String(mins).padStart(2, '0')}m`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  return `${secs}s`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return '0:00';
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
