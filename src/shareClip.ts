import { api } from './api';

// Shared helpers for the battle clip share flow: copy, download, phone share sheet, tracked links.

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Use the older copy path below.
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export function triggerDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export type ClipShareResult = 'shared' | 'downloaded' | 'cancelled';

// Send the MP4 to the phone share sheet when the browser allows it. Otherwise save the file.
export async function shareOrDownloadClip(input: {
  clipUrl: string;
  blob?: Blob | null;
  fileName: string;
  title: string;
  text?: string;
}): Promise<{ result: ClipShareResult; blob: Blob }> {
  let blob = input.blob || null;
  if (!blob) {
    const res = await fetch(input.clipUrl);
    if (!res.ok) {
      throw new Error(res.status === 404 ? 'The clip is not ready yet. Try again in a moment.' : 'Could not load the video. Try again.');
    }
    blob = await res.blob();
  }
  const file = new File([blob], input.fileName, { type: 'video/mp4' });
  const nav = navigator as any;
  if (nav.canShare && nav.share && nav.canShare({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: input.title, text: input.text || input.title });
      return { result: 'shared', blob };
    } catch (err: any) {
      if (err?.name === 'AbortError') return { result: 'cancelled', blob };
      throw err;
    }
  }
  triggerDownload(blob, input.fileName);
  return { result: 'downloaded', blob };
}

export function directTargetUrl(targetType: string, targetId: number): string {
  if (targetType === 'battle') return `${window.location.origin}/battle/${targetId}`;
  if (targetType === 'song') return `${window.location.origin}/song/${targetId}`;
  if (targetType === 'profile' || targetType === 'artist' || targetType === 'user') {
    return `${window.location.origin}/u/${targetId}`;
  }
  return window.location.origin;
}

export async function createTrackedShareUrl(
  targetType: string,
  targetId: number,
  channel: string,
  fallbackUrl: string,
): Promise<string> {
  try {
    const res = await api<{ url: string }>('/api/share-links', {
      body: { targetType, targetId, channel, origin: window.location.origin },
    });
    if (res.url) return res.url;
  } catch {
    // The plain page link still works when tracking is not available.
  }
  return fallbackUrl;
}

export function captionWithLink(template: string, link: string): string {
  return template.replace('{{link}}', link);
}
