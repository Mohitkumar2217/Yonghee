import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { computeSha512Integrity, integrityToHex } from './integrity.js';

test('computeSha512Integrity produces the expected "sha512-<base64>" format', () => {
  const data = Buffer.from('hello world', 'utf8');
  const expected = `sha512-${createHash('sha512').update(data).digest('base64')}`;
  assert.equal(computeSha512Integrity(data), expected);
});

test('computeSha512Integrity is deterministic for the same bytes', () => {
  const data = Buffer.from('deterministic content', 'utf8');
  assert.equal(computeSha512Integrity(data), computeSha512Integrity(Buffer.from(data)));
});

test('computeSha512Integrity differs for different bytes', () => {
  const a = computeSha512Integrity(Buffer.from('a'));
  const b = computeSha512Integrity(Buffer.from('b'));
  assert.notEqual(a, b);
});

test('integrityToHex round-trips correctly against a known hash', () => {
  const data = Buffer.from('round trip me', 'utf8');
  const integrity = computeSha512Integrity(data);
  const hex = integrityToHex(integrity);

  // The hex digest should decode back to the same raw bytes as the
  // original base64 digest.
  const rawFromBase64 = Buffer.from(integrity.slice('sha512-'.length), 'base64');
  assert.equal(hex, rawFromBase64.toString('hex'));
  assert.equal(hex.length, 128); // SHA-512 = 64 bytes = 128 hex chars
});

test('integrityToHex throws on an unsupported/malformed integrity string', () => {
  assert.throws(() => integrityToHex('md5-notsupported'));
  assert.throws(() => integrityToHex('not-even-close'));
  assert.throws(() => integrityToHex(''));
});
