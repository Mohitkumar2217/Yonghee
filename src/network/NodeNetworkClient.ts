import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';

import { NetworkError } from '../errors/index.js';
import type {
  DownloadStreamOptions,
  DownloadStreamResult,
  NetworkClient,
  NetworkResponse,
  RequestOptions,
} from './NetworkClient.js';

/** HTTP statuses worth retrying — the server is likely transiently unavailable. */
const RETRYABLE_STATUSES = new Set([502, 503, 504]);

export interface NodeNetworkClientOptions {
  /**
   * Injectable fetch implementation. Defaults to the global `fetch`.
   * Tests inject a fake here to simulate specific responses/failures
   * without making a real network call.
   */
  fetchImpl?: typeof fetch;
  /**
   * Injectable delay implementation for the backoff between retries.
   * Defaults to a real `setTimeout`-based sleep. Tests inject a no-op
   * (or near-instant) version so retry tests don't actually wait.
   */
  sleepImpl?: (ms: number) => Promise<void>;
  /** Maximum number of attempts (including the first) before giving up. Default 3. */
  maxAttempts?: number;
  /** Base delay for exponential backoff, in milliseconds. Default 200. */
  baseDelayMs?: number;
  /**
   * Timeout applied to every request that doesn't set its own
   * `timeoutMs`. Covers connecting and receiving response headers; it
   * does NOT bound a body that stalls after headers have arrived.
   * Default: none.
   */
  defaultTimeoutMs?: number;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Exponential backoff with jitter, capped at 5s. See ARCHITECTURE.md §9. */
function backoffDelay(attempt: number, baseDelayMs: number): number {
  const exponential = baseDelayMs * 2 ** (attempt - 1);
  const jitter = Math.random() * exponential * 0.3;
  return Math.min(exponential + jitter, 5000);
}

function describeCause(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'AbortError') return 'request timed out';
    return error.message;
  }
  return String(error);
}

function headersToRecord(headers: Headers): Record<string, string> {
  const record: Record<string, string> = {};
  headers.forEach((value, key) => {
    record[key] = value;
  });
  return record;
}

/**
 * Real, network-backed {@link NetworkClient} built on the platform
 * `fetch`. See ARCHITECTURE.md §9.
 */
export class NodeNetworkClient implements NetworkClient {
  private readonly fetchImpl: typeof fetch;
  private readonly sleepImpl: (ms: number) => Promise<void>;
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;
  private readonly defaultTimeoutMs: number | undefined;

  public constructor(options: NodeNetworkClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleepImpl = options.sleepImpl ?? defaultSleep;
    this.maxAttempts = options.maxAttempts ?? 3;
    this.baseDelayMs = options.baseDelayMs ?? 200;
    this.defaultTimeoutMs = options.defaultTimeoutMs;
  }

  public async get(url: string, options: RequestOptions = {}): Promise<NetworkResponse> {
    const response = await this.fetchWithRetry(url, options);
    const body = Buffer.from(await response.arrayBuffer());
    return { status: response.status, headers: headersToRecord(response.headers), body };
  }

  public async downloadStream(
    url: string,
    options: DownloadStreamOptions = {},
  ): Promise<DownloadStreamResult> {
    const response = await this.fetchWithRetry(url, options);
    const headers = headersToRecord(response.headers);

    if (!response.body) {
      return { status: response.status, headers, body: Buffer.alloc(0), integrity: '' };
    }

    const contentLengthHeader = headers['content-length'];
    const totalBytes =
      contentLengthHeader !== undefined && /^\d+$/.test(contentLengthHeader)
        ? Number(contentLengthHeader)
        : null;

    const hash = createHash('sha512');
    const chunks: Buffer[] = [];
    let receivedBytes = 0;

    try {
      // Consuming the WHATWG ReadableStream chunk-by-chunk (rather than
      // response.arrayBuffer(), which buffers the entire body internally
      // before returning anything) is what makes progress callbacks and
      // incremental hashing possible — the hash is updated as each chunk
      // arrives over the network, not by re-hashing the assembled buffer
      // in a separate pass afterward.
      for await (const chunk of Readable.fromWeb(response.body)) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        hash.update(buf);
        chunks.push(buf);
        receivedBytes += buf.byteLength;
        options.onProgress?.(receivedBytes, totalBytes);
      }
    } catch (error) {
      // A drop mid-stream is NOT retried here (see the interface doc
      // comment) — it surfaces immediately so the caller's atomic
      // temp-file pattern can discard the partial download.
      throw new NetworkError(url, describeCause(error), 1);
    }

    return {
      status: response.status,
      headers,
      body: Buffer.concat(chunks),
      integrity: `sha512-${hash.digest('base64')}`,
    };
  }

  /**
   * Shared connection + retry logic for both `get()` and
   * `downloadStream()`: attempts the request up to `maxAttempts` times,
   * retrying transient failures (timeouts, connection errors, and
   * 502/503/504 responses) with exponential backoff. Returns the raw
   * `Response` — callers decide how to consume the body (buffered vs
   * streamed).
   */
  private async fetchWithRetry(url: string, options: RequestOptions): Promise<Response> {
    let lastFailureReason = 'unknown error';

    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      const timeoutController = new AbortController();
      const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
      const timeoutId =
        timeoutMs !== undefined
          ? setTimeout(() => timeoutController.abort(), timeoutMs)
          : undefined;

      try {
        const response = await this.fetchImpl(url, {
          signal: options.signal ?? timeoutController.signal,
        });

        if (RETRYABLE_STATUSES.has(response.status) && attempt < this.maxAttempts) {
          lastFailureReason = `HTTP ${response.status}`;
          await this.sleepImpl(backoffDelay(attempt, this.baseDelayMs));
          continue;
        }

        return response;
      } catch (error) {
        lastFailureReason = describeCause(error);
        if (attempt < this.maxAttempts) {
          await this.sleepImpl(backoffDelay(attempt, this.baseDelayMs));
          continue;
        }
      } finally {
        if (timeoutId !== undefined) clearTimeout(timeoutId);
      }
    }

    throw new NetworkError(url, lastFailureReason, this.maxAttempts);
  }
}
