import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/**
 * Combines conditional CSS classes and resolves Tailwind CSS class conflicts.
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/**
 * Formats a byte count into a human-readable size label (e.g. "2.4 MB").
 */
export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

/**
 * Computes two-character uppercase initials from a display name or fallback string.
 */
export function getInitialsFromName(name?: string | null, fallback = 'U'): string {
  const normalized = (name || '').trim() || fallback;
  const parts = normalized.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Computes initials from structured first/last name fields with an explicit fallback.
 */
export function getUserInitials(
  user?: { firstName?: string | null; lastName?: string | null; email?: string | null } | null,
  fallback = 'U'
): string {
  if (!user) return fallback;
  const first = user.firstName?.[0] || '';
  const last = user.lastName?.[0] || '';
  return (first + last).toUpperCase() || user.email?.[0]?.toUpperCase() || fallback;
}
