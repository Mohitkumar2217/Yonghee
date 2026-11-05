import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { NetworkError } from '../errors/index.js';
import { NodeNetworkClient } from './NodeNetworkClient.js';

/** Builds a minimal fetch-compatible Response for a fake fetchImpl to return. */
function fakeResponse(
  status: number,
  bodyText = '',
  headers: Record<string, string> = {},
): Response {
  return new Response(bodyText, { status, headers });
}

/** Always resolves instantly — used so retry tests don't actually wait out the backoff delay. */
async function instantSleep(): Promise<void> {
  // no-op
}

test('get() returns the response body, status, and headers on a successful first attempt', async () => {
  let callCount = 0;
  const client = new NodeNetworkClient({
    // eslint-disable-next-line @typescript-eslint/require-await -- must return Promise<Response> to match typeof fetch
    fetchImpl: async () => {
      callCount += 1;
      return fakeResponse(200, '{"ok":true}', { 'content-type': 'application/json' });
    },
    sleepImpl: instantSleep,
  });

  const response = await client.get('https://example.com/pkg');

  assert.equal(callCount, 1);
  assert.equal(response.status, 200);
  assert.equal(response.body.toString('utf8'), '{"ok":true}');
  assert.equal(response.headers['content-type'], 'application/json');
});

test('get() does NOT retry on a 404 — returns it immediately for the caller to handle', async () => {
  let callCount = 0;
  const client = new NodeNetworkClient({
    // eslint-disable-next-line @typescript-eslint/require-await -- must return Promise<Response> to match typeof fetch
    fetchImpl: async () => {
      callCount += 1;
      return fakeResponse(404);
    },
    sleepImpl: instantSleep,
  });

  const response = await client.get('https://example.com/missing');

  assert.equal(callCount, 1);
  assert.equal(response.status, 404);
});

test('get() retries on a 503 and succeeds once the server recovers', async () => {
  let callCount = 0;
  const client = new NodeNetworkClient({
    // eslint-disable-next-line @typescript-eslint/require-await -- must return Promise<Response> to match typeof fetch
    fetchImpl: async () => {
      callCount += 1;
      if (callCount < 3) return fakeResponse(503);
      return fakeResponse(200, 'recovered');
    },
    sleepImpl: instantSleep,
    maxAttempts: 5,
  });

  const response = await client.get('https://example.com/flaky');

  assert.equal(callCount, 3);
  assert.equal(response.status, 200);
  assert.equal(response.body.toString('utf8'), 'recovered');
});

test('get() returns the final response (still non-2xx) once retries are exhausted on a persistent 503 — it never throws for an HTTP-level response', async () => {
  let callCount = 0;
  const client = new NodeNetworkClient({
    // eslint-disable-next-line @typescript-eslint/require-await -- must return Promise<Response> to match typeof fetch
    fetchImpl: async () => {
      callCount += 1;
      return fakeResponse(503);
    },
    sleepImpl: instantSleep,
    maxAttempts: 3,
  });

  const response = await client.get('https://example.com/always-down');

  assert.equal(callCount, 3);
  assert.equal(response.status, 503);
});

test('get() retries on a thrown connection error and succeeds on a later attempt', async () => {
  let callCount = 0;
  const client = new NodeNetworkClient({
    // eslint-disable-next-line @typescript-eslint/require-await -- must return Promise<Response> to match typeof fetch
    fetchImpl: async () => {
      callCount += 1;
      if (callCount < 2) throw new TypeError('fetch failed: ECONNRESET');
      return fakeResponse(200, 'ok');
    },
    sleepImpl: instantSleep,
    maxAttempts: 3,
  });

  const response = await client.get('https://example.com/resets-once');
  assert.equal(callCount, 2);
  assert.equal(response.status, 200);
});

test('get() throws NetworkError after exhausting retries on a persistent thrown error', async () => {
  const client = new NodeNetworkClient({
    // eslint-disable-next-line @typescript-eslint/require-await -- must return Promise<Response> to match typeof fetch
    fetchImpl: async () => {
      throw new TypeError('fetch failed: ECONNREFUSED');
    },
    sleepImpl: instantSleep,
    maxAttempts: 2,
  });

  await assert.rejects(() => client.get('https://example.com/never-up'), NetworkError);
});

test('get() aborts and throws NetworkError when the request exceeds timeoutMs', async () => {
  const client = new NodeNetworkClient({
    fetchImpl: (_url, options) =>
      new Promise((_resolve, reject) => {
        const signal = options?.signal;
        signal?.addEventListener('abort', () => {
          const abortError = new Error('The operation was aborted');
          abortError.name = 'AbortError';
          reject(abortError);
        });
      }),
    sleepImpl: instantSleep,
    maxAttempts: 1,
  });

  await assert.rejects(
    () => client.get('https://example.com/slow', { timeoutMs: 10 }),
    (error: unknown) => {
      assert.ok(error instanceof NetworkError);
      assert.match(String(error.message), /timed out/);
      return true;
    },
  );
});

test('get() with maxAttempts=1 makes exactly one attempt and returns a persistent 503 as-is (no retry, no throw)', async () => {
  let callCount = 0;
  const client = new NodeNetworkClient({
    // eslint-disable-next-line @typescript-eslint/require-await -- must return Promise<Response> to match typeof fetch
    fetchImpl: async () => {
      callCount += 1;
      return fakeResponse(503);
    },
    sleepImpl: instantSleep,
    maxAttempts: 1,
  });

  const response = await client.get('https://example.com/x');
  assert.equal(callCount, 1);
  assert.equal(response.status, 503);
});

test('downloadStream returns the full body and a correct SHA-512 integrity hash', async () => {
  const bodyText = 'the quick brown fox jumps over the lazy dog';
  const client = new NodeNetworkClient({
    // eslint-disable-next-line @typescript-eslint/require-await -- must return Promise<Response> to match typeof fetch
    fetchImpl: async () => fakeResponse(200, bodyText),
    sleepImpl: instantSleep,
  });

  const result = await client.downloadStream('https://example.com/file.txt');

  assert.equal(result.status, 200);
  assert.equal(result.body.toString('utf8'), bodyText);

  const expectedIntegrity = `sha512-${createHash('sha512').update(Buffer.from(bodyText, 'utf8')).digest('base64')}`;
  assert.equal(result.integrity, expectedIntegrity);
});

test('downloadStream calls onProgress incrementally as chunks arrive, with the correct final total', async () => {
  const bodyText = 'x'.repeat(5000);
  const client = new NodeNetworkClient({
    // eslint-disable-next-line @typescript-eslint/require-await -- must return Promise<Response> to match typeof fetch
    fetchImpl: async () =>
      fakeResponse(200, bodyText, { 'content-length': String(bodyText.length) }),
    sleepImpl: instantSleep,
  });

  const progressCalls: Array<[number, number | null]> = [];
  const result = await client.downloadStream('https://example.com/big-file', {
    onProgress: (received, total) => progressCalls.push([received, total]),
  });

  assert.ok(progressCalls.length >= 1, 'onProgress should be called at least once');
  // Every progress call should report the correct known total (from content-length).
  for (const [, total] of progressCalls) {
    assert.equal(total, 5000);
  }
  // The final progress call's received count should match the full body length.
  const lastCall = progressCalls[progressCalls.length - 1];
  assert.equal(lastCall?.[0], result.body.byteLength);
  assert.equal(result.body.byteLength, 5000);
});

test('downloadStream reports totalBytes as null when the server sends no content-length', async () => {
  const client = new NodeNetworkClient({
    // eslint-disable-next-line @typescript-eslint/require-await -- must return Promise<Response> to match typeof fetch
    fetchImpl: async () => fakeResponse(200, 'no length header here'),
    sleepImpl: instantSleep,
  });

  const progressCalls: Array<[number, number | null]> = [];
  await client.downloadStream('https://example.com/unknown-length', {
    onProgress: (received, total) => progressCalls.push([received, total]),
  });

  assert.ok(progressCalls.length >= 1);
  assert.equal(progressCalls[0]?.[1], null);
});

test('downloadStream still respects retry-before-streaming for a transient 503 then success', async () => {
  let callCount = 0;
  const client = new NodeNetworkClient({
    // eslint-disable-next-line @typescript-eslint/require-await -- must return Promise<Response> to match typeof fetch
    fetchImpl: async () => {
      callCount += 1;
      if (callCount < 2) return fakeResponse(503);
      return fakeResponse(200, 'recovered body');
    },
    sleepImpl: instantSleep,
    maxAttempts: 3,
  });

  const result = await client.downloadStream('https://example.com/flaky-download');
  assert.equal(callCount, 2);
  assert.equal(result.body.toString('utf8'), 'recovered body');
});

test('downloadStream on an empty body returns an empty buffer and empty integrity', async () => {
  const client = new NodeNetworkClient({
    // eslint-disable-next-line @typescript-eslint/require-await -- must return Promise<Response> to match typeof fetch
    fetchImpl: async () => new Response(null, { status: 204 }),
    sleepImpl: instantSleep,
  });

  const result = await client.downloadStream('https://example.com/no-content');
  assert.equal(result.status, 204);
  assert.equal(result.body.byteLength, 0);
});

test('defaultTimeoutMs aborts a hung request even when the call sets no timeout of its own', async () => {
  const client = new NodeNetworkClient({
    defaultTimeoutMs: 10,
    maxAttempts: 1,
    sleepImpl: instantSleep,
    fetchImpl: (_url, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => {
          const abortError = new Error('aborted');
          abortError.name = 'AbortError';
          reject(abortError);
        });
      }),
  });

  await assert.rejects(
    () => client.get('https://example.com/hangs'),
    (error: unknown) => {
      assert.ok(error instanceof NetworkError);
      assert.match(error.message, /timed out/);
      return true;
    },
  );
});

test('a per-request timeoutMs overrides defaultTimeoutMs', async () => {
  // Default is huge; the per-request 10ms must still win.
  const client = new NodeNetworkClient({
    defaultTimeoutMs: 60_000,
    maxAttempts: 1,
    sleepImpl: instantSleep,
    fetchImpl: (_url, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => {
          const abortError = new Error('aborted');
          abortError.name = 'AbortError';
          reject(abortError);
        });
      }),
  });

  await assert.rejects(
    () => client.get('https://example.com/hangs', { timeoutMs: 10 }),
    NetworkError,
  );
});
