/**
 * Sanitizes a user- or server-supplied filename prior to client Blob download
 * or display to strip path traversal segments, C0/C1 controls, and BiDi override characters.
 */
export function sanitizeDownloadFilename(raw: string): string {
  if (!raw || typeof raw !== 'string') {
    return 'download';
  }
  const normalized = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1F\x7F-\x9F\u202A-\u202E\u2066-\u2069\u200B-\u200F\u2060\u180E\uFEFF\u061C]/g, '')
    .replace(/\\/g, '/');
  const base = normalized.split('/').pop() || '';
  const cleaned = base.replace(/[?%*:|"<>]/g, '_').replace(/^\.+/, '').trim();
  if (!cleaned) return 'download';
  if (cleaned.length <= 255) return cleaned;
  const lastDot = cleaned.lastIndexOf('.');
  if (lastDot > 0) {
    const ext = cleaned.slice(lastDot);
    return `${cleaned.slice(0, Math.max(1, 255 - ext.length))}${ext}`;
  }
  return cleaned.slice(0, 255);
}
