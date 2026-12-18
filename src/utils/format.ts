import { Timestamp } from 'firebase/firestore';

export function generateAfxId(): string {
  const digits = Math.floor(100000 + Math.random() * 900000);
  return `AFX-${digits}`;
}

export function sanitizeId(input: string, maxLen = 128): string {
  return input.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, maxLen);
}

export function sanitizeUsername(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9_.]/g, '')
    .slice(0, 32);
  if (cleaned.length >= 3) return cleaned;
  return `afx_${Math.floor(1000 + Math.random() * 9000)}`;
}

export function sanitizeText(input: string, maxLength: number): string {
  return input.trim().slice(0, maxLength);
}

export function isValidAfxId(value: string): boolean {
  return /^AFX-[0-9]{6}$/.test(value.trim().toUpperCase());
}

export function buildConversationId(uid1: string, uid2: string): string {
  return [uid1, uid2].sort().join('_');
}

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export function toMillis(ts: unknown): number {
  if (!ts) return 0;
  if (ts instanceof Timestamp) return ts.toMillis();
  if (typeof ts === 'object' && ts !== null && 'seconds' in ts) {
    const s = (ts as { seconds: number }).seconds;
    return typeof s === 'number' ? s * 1000 : 0;
  }
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

export function formatRelativeTime(ts: unknown): string {
  const ms = toMillis(ts);
  if (!ms) return '';
  const diffSec = Math.floor((Date.now() - ms) / 1000);
  if (diffSec < 45) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) {
    return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  if (diffSec < 604800) {
    return new Date(ms).toLocaleDateString([], { weekday: 'short' });
  }
  return new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function formatClockTime(ts: unknown): string {
  const ms = toMillis(ts);
  if (!ms) return '';
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatFullDateTime(ts: unknown): string {
  const ms = toMillis(ts);
  if (!ms) return '—';
  return new Date(ms).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getInitials(name: string): string {
  const parts = (name || 'AF').trim().split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (name || 'AF').slice(0, 2).toUpperCase();
}
