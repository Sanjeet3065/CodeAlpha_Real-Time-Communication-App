const BIDI_CONTROL_REGEX = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/g;
const INVISIBLE_FORMAT_REGEX = /[\u200B-\u200D\u2060\u180E\uFEFF]/g;
// eslint-disable-next-line no-control-regex
const SINGLE_LINE_CONTROL_REGEX = /[\x00-\x1F\x7F-\x9F]/g;
// eslint-disable-next-line no-control-regex
const MULTI_LINE_CONTROL_REGEX = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/g;

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const DEFAULT_MAX_DEPTH = 20;

export interface SanitizePlainTextOptions {
  allowNewlines?: boolean;
}

/**
 * Strips C0/C1 control characters, BiDi overrides (Trojan Source / filename spoofing),
 * and zero-width invisible characters from user-supplied text.
 */
export function sanitizePlainText(
  value: string,
  options: SanitizePlainTextOptions = {}
): string {
  const withoutBidi = value
    .replace(BIDI_CONTROL_REGEX, '')
    .replace(INVISIBLE_FORMAT_REGEX, '');

  if (options.allowNewlines) {
    return withoutBidi
      .replace(/\r\n?/g, '\n')
      .replace(MULTI_LINE_CONTROL_REGEX, '');
  }

  return withoutBidi
    .replace(/[\r\n\t]+/g, ' ')
    .replace(SINGLE_LINE_CONTROL_REGEX, '');
}

/**
 * Checks whether an object key is unsafe (NoSQL `$` operator or prototype-pollution gadget).
 */
export function isDangerousObjectKey(key: string): boolean {
  return key.startsWith('$') || FORBIDDEN_OBJECT_KEYS.has(key);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  if (Array.isArray(value)) return false;
  if (value instanceof Date || Buffer.isBuffer(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Recursively removes `$`-prefixed keys and prototype-pollution keys (`__proto__`,
 * `constructor`, `prototype`) in-place from parsed request objects (body/query/params).
 */
export function sanitizeDangerousKeysInPlace(
  input: unknown,
  depth = 0,
  seen = new WeakSet<object>()
): void {
  if (depth >= DEFAULT_MAX_DEPTH || typeof input !== 'object' || input === null) {
    return;
  }

  if (seen.has(input)) {
    return;
  }
  seen.add(input);

  if (Array.isArray(input)) {
    for (const item of input) {
      sanitizeDangerousKeysInPlace(item, depth + 1, seen);
    }
    return;
  }

  if (!isPlainRecord(input)) {
    return;
  }

  for (const key of Object.getOwnPropertyNames(input)) {
    if (isDangerousObjectKey(key)) {
      delete input[key];
      continue;
    }

    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor || !('value' in descriptor)) {
      continue;
    }

    sanitizeDangerousKeysInPlace(descriptor.value, depth + 1, seen);
  }
}

/**
 * Returns a cleaned copy of an untrusted object with `$` operators and prototype
 * pollution keys stripped recursively.
 */
export function stripDangerousKeys<T>(input: T, depth = 0): T {
  if (depth >= DEFAULT_MAX_DEPTH || typeof input !== 'object' || input === null) {
    return input;
  }

  if (Array.isArray(input)) {
    return input.map((item) => stripDangerousKeys(item, depth + 1)) as unknown as T;
  }

  if (!isPlainRecord(input)) {
    return input;
  }

  const out: Record<string, unknown> = {};
  for (const key of Object.keys(input)) {
    if (isDangerousObjectKey(key)) {
      continue;
    }
    out[key] = stripDangerousKeys(input[key], depth + 1);
  }
  return out as T;
}
