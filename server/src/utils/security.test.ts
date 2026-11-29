import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import { hashPassword, verifyPassword } from './password.js';
import {
  generateAccessToken,
  verifyAccessToken,
  generateRefreshToken,
  hashToken,
} from './tokens.js';
import { verifyHttpOriginHeaders } from '../middlewares/originAuth.js';
import {
  getRefreshCookieOptions,
  setRefreshCookie,
  clearRefreshCookie,
  REFRESH_COOKIE_NAME,
} from './cookies.js';
import { registerSchema, loginSchema } from '../schemas/auth.schema.js';
import {
  sanitizePlainText,
  sanitizeDangerousKeysInPlace,
  stripDangerousKeys,
} from './textSanitizer.js';
import { setByPath, unsetByPath } from '../repositories/supabaseDocEngine.js';
import { buildMeetingPgRow, mapMeetingRowToDoc } from '../repositories/supabaseMappers.js';
import { DANGEROUS_EXTENSIONS, sanitizeFilename } from '../schemas/file.schema.js';
import { sendChatMessageSchema } from '../schemas/chat.schema.js';
import { updateMeetingSettingsSchema } from '../schemas/meeting.schema.js';
import { validateLocalFileArchive } from './archiveValidation.js';
import { LiveKitService } from '../services/livekit.service.js';

describe('Security Utilities — Argon2id & JWT', () => {
  it('should hash and verify passwords using Argon2id', async () => {
    const rawPassword = 'StrongPassword123!';
    const hash = await hashPassword(rawPassword);

    assert.ok(hash.startsWith('$argon2id$'), 'Hash must use the argon2id algorithm');
    assert.ok(hash.includes('m=65536'), 'Memory cost must be 65536 KB (64MB)');
    assert.ok(hash.includes('t=3'), 'Time cost must be 3 iterations');
    assert.ok(hash.includes('p=1'), 'Parallelism must be 1 thread');

    const isValid = await verifyPassword(rawPassword, hash);
    assert.strictEqual(isValid, true, 'Valid password verification must succeed');

    const isInvalid = await verifyPassword('WrongPassword123!', hash);
    assert.strictEqual(isInvalid, false, 'Invalid password verification must fail');
  });

  it('should generate and verify JWT access tokens', () => {
    const payload = {
      sub: '6650a12f84b3e8a1d044a101',
      email: 'alex.morgan@connectly.io',
      firstName: 'Alex',
      lastName: 'Morgan',
    };

    const token = generateAccessToken(payload);
    assert.ok(typeof token === 'string' && token.length > 20);

    const decoded = verifyAccessToken(token);
    assert.strictEqual(decoded.sub, payload.sub);
    assert.strictEqual(decoded.email, payload.email);
    assert.strictEqual(decoded.firstName, payload.firstName);
    assert.strictEqual(decoded.lastName, payload.lastName);
  });

  it('should generate cryptographically random 64-hex-char refresh tokens', () => {
    const token1 = generateRefreshToken();
    const token2 = generateRefreshToken();

    assert.strictEqual(token1.length, 64);
    assert.strictEqual(token2.length, 64);
    assert.notStrictEqual(token1, token2);
    assert.match(token1, /^[0-9a-f]{64}$/);
  });

  it('should deterministically compute SHA-256 token hashes', () => {
    const token = 'sample_refresh_token_string_for_testing';
    const hash1 = hashToken(token);
    const hash2 = hashToken(token);

    assert.strictEqual(hash1, hash2);
    assert.strictEqual(hash1.length, 64);
  });
});

describe('Cookie Configuration & Security Options', () => {
  it('should enforce Secure=true, HttpOnly=true, SameSite=lax in production', () => {
    const prodOptions = getRefreshCookieOptions('production');

    assert.strictEqual(prodOptions.httpOnly, true, 'Production cookie must be HttpOnly');
    assert.strictEqual(prodOptions.secure, true, 'Production cookie must have Secure=true (HTTPS only)');
    assert.strictEqual(prodOptions.sameSite, 'lax', 'Production cookie must use SameSite=lax');
    assert.strictEqual(prodOptions.path, '/api', 'Cookie must be scoped strictly to /api');
    assert.strictEqual(prodOptions.maxAge, 7 * 24 * 60 * 60 * 1000, 'Cookie maxAge must be 7 days');
  });

  it('should permit Secure=false for localhost development while preserving HttpOnly=true and SameSite=lax', () => {
    const devOptions = getRefreshCookieOptions('development');

    assert.strictEqual(devOptions.httpOnly, true, 'Dev cookie must remain HttpOnly');
    assert.strictEqual(devOptions.secure, false, 'Dev cookie must have Secure=false for local HTTP');
    assert.strictEqual(devOptions.sameSite, 'lax', 'Dev cookie must use SameSite=lax');
    assert.strictEqual(devOptions.path, '/api', 'Dev cookie must be scoped to /api');
    assert.strictEqual(devOptions.maxAge, 7 * 24 * 60 * 60 * 1000);
  });

  it('should set and clear refresh cookies via Express response methods', () => {
    let setCookieCalled = false;
    let clearCookieCalled = false;

    const mockResSet = {
      cookie: (name: string, val: string, opts: any) => {
        setCookieCalled = true;
        assert.strictEqual(name, REFRESH_COOKIE_NAME);
        assert.strictEqual(val, 'dummy_token_64');
        assert.strictEqual(opts.httpOnly, true);
        assert.strictEqual(opts.path, '/api');
      },
    } as any;

    setRefreshCookie(mockResSet, 'dummy_token_64');
    assert.strictEqual(setCookieCalled, true);

    const mockResClear = {
      clearCookie: (name: string, opts: any) => {
        clearCookieCalled = true;
        assert.strictEqual(name, REFRESH_COOKIE_NAME);
        assert.strictEqual(opts.httpOnly, true);
        assert.strictEqual(opts.path, '/api');
        assert.strictEqual(opts.maxAge, undefined, 'clearCookie must not define maxAge');
      },
    } as any;

    clearRefreshCookie(mockResClear);
    assert.strictEqual(clearCookieCalled, true);
  });
});

describe('Input Validation Schemas', () => {
  it('should accept valid registration payloads', () => {
    const validData = {
      email: 'valid.user@connectly.io',
      password: 'SecurePassword123!',
      firstName: 'John',
      lastName: 'Doe',
    };

    const result = registerSchema.safeParse(validData);
    assert.strictEqual(result.success, true);
  });

  it('should reject registration payloads that fail complexity rules', () => {
    // Missing symbol
    const noSymbol = registerSchema.safeParse({
      email: 'user@test.com',
      password: 'Password123',
      firstName: 'A',
      lastName: 'B',
    });
    assert.strictEqual(noSymbol.success, false);

    // Missing uppercase
    const noUpper = registerSchema.safeParse({
      email: 'user@test.com',
      password: 'password123!',
      firstName: 'A',
      lastName: 'B',
    });
    assert.strictEqual(noUpper.success, false);

    // Less than 8 chars
    const tooShort = registerSchema.safeParse({
      email: 'user@test.com',
      password: 'Pass1!',
      firstName: 'A',
      lastName: 'B',
    });
    assert.strictEqual(tooShort.success, false);

    // Invalid email
    const badEmail = registerSchema.safeParse({
      email: 'not-an-email',
      password: 'Password123!',
      firstName: 'A',
      lastName: 'B',
    });
    assert.strictEqual(badEmail.success, false);
  });

  it('should validate login payloads', () => {
    const validLogin = loginSchema.safeParse({
      email: 'user@connectly.io',
      password: 'AnyPassword123!',
    });
    assert.strictEqual(validLogin.success, true);

    const emptyPassword = loginSchema.safeParse({
      email: 'user@connectly.io',
      password: '',
    });
    assert.strictEqual(emptyPassword.success, false);
  });

  it('rejects unsigned alg=none or mismatched-algorithm JWTs', () => {
    const unsigned = jwt.sign(
      { sub: '6650a12f84b3e8a1d044a101', email: 'a@b.com', firstName: 'A', lastName: 'B' },
      '',
      { algorithm: 'none' }
    );
    assert.throws(() => verifyAccessToken(unsigned));
  });

  it('enforces constant-time X-Proxy-Secret verification for Socket.IO and LiveKit upgrades', () => {
    const validSecret = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const missing = verifyHttpOriginHeaders('/socket.io/', {}, { proxySecretOverride: validSecret });
    assert.strictEqual(missing.allowed, false);
    assert.strictEqual(missing.statusCode, 403);

    const wrong = verifyHttpOriginHeaders(
      '/livekit-signal/rtc',
      { 'x-proxy-secret': 'wrong' },
      { proxySecretOverride: validSecret }
    );
    assert.strictEqual(wrong.allowed, false);

    const ok = verifyHttpOriginHeaders(
      '/socket.io/',
      { 'x-proxy-secret': validSecret, 'x-verified-client-ip': '203.0.113.5' },
      { proxySecretOverride: validSecret }
    );
    assert.strictEqual(ok.allowed, true);
    assert.strictEqual(ok.verifiedClientIp, '203.0.113.5');
  });
});

function buildStoredZipArchive(entries: Array<{ name: string; content: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const data = entry.content;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8); // store
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(0, 14);
    localHeader.writeUInt32LE(data.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, data);

    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(20, 4);
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt16LE(0, 8);
    cdHeader.writeUInt16LE(0, 10);
    cdHeader.writeUInt16LE(0, 12);
    cdHeader.writeUInt16LE(0, 14);
    cdHeader.writeUInt32LE(0, 16);
    cdHeader.writeUInt32LE(data.length, 20);
    cdHeader.writeUInt32LE(data.length, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt16LE(0, 30);
    cdHeader.writeUInt16LE(0, 32);
    cdHeader.writeUInt16LE(0, 34);
    cdHeader.writeUInt16LE(0, 36);
    cdHeader.writeUInt32LE(0, 38);
    cdHeader.writeUInt32LE(offset, 42);

    cdParts.push(cdHeader, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }

  const cdBuffer = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuffer, eocd]);
}

describe('Phase 2 Deep Hardening — Sanitizers, NoSQL Guards, Archives & LiveKit TTL', () => {
  it('strips BiDi overrides, zero-width invisibles, and C0/C1 controls cleanly', () => {
    const spoofed = '\u202Egpj.exe\u200B\x00hello\x1b[31m\nworld\u2066';
    assert.strictEqual(sanitizePlainText(spoofed), 'gpj.exehello[31m world');
    assert.strictEqual(sanitizePlainText('a\r\nb\x00c', { allowNewlines: true }), 'a\nbc');

    const invisibleChat = sendChatMessageSchema.safeParse({ content: '\u200B\u202E\x07   ' });
    assert.strictEqual(invisibleChat.success, false, 'Invisible-only chat must be rejected');
  });

  it('strips $ operators and prototype-pollution keys across request objects and doc paths', () => {
    const payload: Record<string, unknown> = {
      email: 'alice@example.com',
      $ne: 'bypass',
      nested: [{ $gt: 0, safe: 42 }],
    };
    Object.defineProperty(payload, '__proto__', {
      value: { polluted: true },
      enumerable: true,
      configurable: true,
    });
    payload['constructor'] = { prototype: { pwned: true } };

    sanitizeDangerousKeysInPlace(payload);
    assert.strictEqual('$ne' in payload, false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(payload, '__proto__'), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(payload, 'constructor'), false);
    assert.deepStrictEqual(payload.nested, [{ safe: 42 }]);

    const cleanedCopy = stripDangerousKeys({ a: 1, $where: '1=1', sub: { prototype: 'bad', ok: true } });
    assert.deepStrictEqual(cleanedCopy, { a: 1, sub: { ok: true } });

    const doc: Record<string, unknown> = {};
    assert.throws(() => setByPath(doc, '__proto__.polluted', true));
    assert.throws(() => setByPath(doc, 'constructor.prototype.pwned', true));
    assert.throws(() => unsetByPath(doc, '$set.role'));
    assert.strictEqual(({} as Record<string, unknown>).polluted, undefined);
  });

  it('rejects macro-enabled files, sanitizes BiDi filenames, and validates >64KB disk archives without false positives', async () => {
    for (const ext of ['docm', 'xlsm', 'pptm', 'hta', 'lnk', 'svg']) {
      assert.ok(DANGEROUS_EXTENSIONS.includes(ext), `Expected .${ext} to be blocked`);
    }

    assert.strictEqual(
      sanitizeFilename('../../\u202Eevil\u200Breport\x00.pdf'),
      'evilreport.pdf'
    );

    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'connectly-arch-test-'));
    try {
      // 1. Valid >128KB DOCX file (exceeds 64KB initial buffer sample)
      const validDocxBytes = buildStoredZipArchive([
        { name: '[Content_Types].xml', content: Buffer.from('<Types/>', 'utf8') },
        { name: 'word/document.xml', content: Buffer.alloc(130 * 1024, 0x41) },
      ]);
      const validPath = path.join(tmpDir, 'large-valid.docx');
      await fs.promises.writeFile(validPath, validDocxBytes);
      const validResult = await validateLocalFileArchive(validPath, validDocxBytes.length, 'docx');
      assert.strictEqual(validResult.isValid, true);

      // 2. Macro-smuggled >128KB DOCX containing word/vbaProject.bin
      const macroDocxBytes = buildStoredZipArchive([
        { name: '[Content_Types].xml', content: Buffer.from('<Types/>', 'utf8') },
        { name: 'word/document.xml', content: Buffer.alloc(130 * 1024, 0x41) },
        { name: 'word/vbaProject.bin', content: Buffer.from('VBA', 'utf8') },
      ]);
      const macroPath = path.join(tmpDir, 'macro-smuggled.docx');
      await fs.promises.writeFile(macroPath, macroDocxBytes);
      await assert.rejects(
        () => validateLocalFileArchive(macroPath, macroDocxBytes.length, 'docx'),
        { code: 'DANGEROUS_FILE_IN_ARCHIVE' }
      );

      // 3. Executable hidden after >128KB inside a generic ZIP
      const trojanZipBytes = buildStoredZipArchive([
        { name: 'readme.txt', content: Buffer.alloc(130 * 1024, 0x42) },
        { name: 'dropper.docm', content: Buffer.from('macro', 'utf8') },
      ]);
      const trojanPath = path.join(tmpDir, 'trojan.zip');
      await fs.promises.writeFile(trojanPath, trojanZipBytes);
      await assert.rejects(
        () => validateLocalFileArchive(trojanPath, trojanZipBytes.length, 'zip'),
        { code: 'DANGEROUS_FILE_IN_ARCHIVE' }
      );
    } finally {
      await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('validates allowParticipantWhiteboard setting and clamps LiveKit JWT TTL to remaining meeting lifetime', async () => {
    const parsedSettings = updateMeetingSettingsSchema.safeParse({
      allowParticipantWhiteboard: true,
    });
    assert.strictEqual(parsedSettings.success, true);

    const lk = new LiveKitService({
      config: {
        url: 'wss://test.livekit.cloud',
        apiKey: 'devkey_0123456789abcdef',
        apiSecret: 'secret_0123456789abcdef0123456789abcdef',
        tokenTtlSeconds: 600,
      },
      nodeEnv: 'development',
    });

    const bundle = await lk.generateParticipantToken({
      meetingId: '6650a12f84b3e8a1d044a101',
      userId: '6650a12f84b3e8a1d044a102',
      displayName: 'Sanjeet',
      role: 'participant',
      maxParticipants: 10,
      tokenEpoch: 1,
      sessionId: 'sess_abc123',
      maxTtlSeconds: 25,
      provisionRoom: false,
    });

    assert.strictEqual(bundle.ttlSeconds, 25);
    const decoded = jwt.decode(bundle.token) as { exp?: number; iat?: number; nbf?: number } | null;
    const issuedAtSec = decoded?.nbf ?? decoded?.iat;
    assert.ok(decoded && typeof decoded.exp === 'number' && typeof issuedAtSec === 'number');
    assert.strictEqual(decoded.exp - issuedAtSec, 25);
  });

  it('preserves allowParticipantWhiteboard setting across Supabase PostgreSQL row mappers', () => {
    const meetingId = '6650a12f84b3e8a1d044a101';
    const hostId = '6650a12f84b3e8a1d044a102';
    const pgRow = buildMeetingPgRow({
      _id: meetingId,
      meetingCode: 'cly-abc-def',
      title: 'Supabase Sync Check',
      hostId,
      originalHostId: hostId,
      status: 'ACTIVE',
      isLocked: false,
      maxParticipants: 25,
      activeParticipantCount: 1,
      settings: {
        waitingRoomEnabled: true,
        allowCoHostAdmit: true,
        allowCoHostRemove: true,
        allowCoHostLock: false,
        allowParticipantWhiteboard: true,
      },
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const mapped = mapMeetingRowToDoc({
      ...pgRow,
      created_at: pgRow.created_at,
      updated_at: pgRow.updated_at,
    });
    assert.strictEqual(mapped.settings.allowParticipantWhiteboard, true);
    assert.strictEqual(mapped.settings.waitingRoomEnabled, true);
  });
});
