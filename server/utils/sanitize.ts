import path from 'node:path';

const SCRIPT_STYLE_REGEX = /<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi;
const HTML_TAG_REGEX = /<\/?[^>]+(>|$)/g;
const DANGEROUS_URI_REGEX = /\b(javascript|vbscript|data)\s*:/gi;
const CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Strips script/iframe/style blocks, HTML tags, dangerous URI schemes, and null/control bytes
 * from user-supplied text before persistence.
 */
export function sanitizeString(input: string, maxLength = 4000): string {
  return input
    .replace(CONTROL_CHARS_REGEX, '')
    .replace(SCRIPT_STYLE_REGEX, '')
    .replace(HTML_TAG_REGEX, '')
    .replace(DANGEROUS_URI_REGEX, '')
    .trim()
    .slice(0, maxLength);
}

/**
 * Recursively sanitizes all string properties inside a plain JSON-serializable object or array.
 */
export function sanitizeRecord<T>(value: T): T {
  if (typeof value === 'string') {
    return sanitizeString(value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeRecord(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const safeKey = sanitizeString(k, 100);
      if (safeKey === '__proto__' || safeKey === 'constructor' || safeKey === 'prototype') {
        continue;
      }
      out[safeKey] = sanitizeRecord(v);
    }
    return out as T;
  }
  return value;
}

/**
 * Validates that an uploaded filename does not attempt path traversal or contain
 * directory separators, null bytes, or unsafe characters.
 */
export function isSafeUploadFilename(originalName: string): boolean {
  if (!originalName || originalName.length > 255) return false;
  if (originalName.includes('\0')) return false;
  if (originalName.includes('..')) return false;
  if (originalName.includes('/') || originalName.includes('\\')) return false;
  const base = path.basename(originalName);
  if (base !== originalName) return false;
  return /^[a-zA-Z0-9._\-\s()]+$/.test(base);
}
