import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeDownloadFilename } from './filename.ts';

describe('sanitizeDownloadFilename', () => {
  it('strips path traversal, BiDi overrides, zero-width chars, and control bytes', () => {
    assert.strictEqual(
      sanitizeDownloadFilename('../../\u202Egpj.exe\u200B\x00note.png'),
      'gpj.exenote.png'
    );
    assert.strictEqual(sanitizeDownloadFilename('..\\.hidden'), 'hidden');
    assert.strictEqual(sanitizeDownloadFilename(''), 'download');
  });
});
