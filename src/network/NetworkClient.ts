/** Options controlling a single network request. */
export interface RequestOptions {
  /** Milliseconds before the request is aborted. Omit for no timeout. */
  timeoutMs?: number;
  /** Lets a caller cancel the request externally (e.g. on operation-wide abort). */
  signal?: AbortSignal;
}

export interface NetworkResponse {
  status: number;
  headers: Readonly<Record<string, string>>;
  body: Buffer;
}

export interface DownloadStreamOptions extends RequestOptions {
  /**
   * Called after each chunk arrives. `totalBytes` is the value of the
   * response's `content-length` header, or `null` if the server didn't
   * send one (chunked transfer encoding, unknown-length streams, etc).
   */
  onProgress?: (receivedBytes: number, totalBytes: number | null) => void;
}

export interface DownloadStreamResult {
  status: number;
  headers: Readonly<Record<string, string>>;
  body: Buffer;
  /**
   * SHA-512 integrity hash ("sha512-<base64>"), computed incrementally
   * as each chunk arrived over the network — not by re-hashing the
   * assembled buffer as a separate pass afterward. Empty string if the
   * response had no body.
   */
  integrity: string;
}

/**
 * The networking abstraction. See ARCHITECTURE.md §9. Deliberately has
 * no dependency on `FileSystem` — it only ever hands back bytes in
 * memory; writing those bytes to disk is the caller's job (e.g.
 * `NpmRegistry.downloadPackage`, which has both a NetworkClient and a
 * FileSystem injected). This keeps NetworkClient reusable for anything
 * that needs bytes over HTTP, not just file downloads.
 */
export interface NetworkClient {
  /**
   * Fetches `url`, retrying transient failures (timeouts, connection
   * resets, 502/503/504) with exponential backoff. Does NOT retry on
   * 4xx responses — those are real errors, not transient ones.
   *
   * Never throws for an HTTP-level response, even a persistent 5xx
   * after retries are exhausted — it always just returns whatever the
   * last attempt got, and callers inspect `status` themselves (e.g. to
   * turn a 404 into `PackageNotFoundError`, or any non-2xx into
   * `NetworkError`, as `NpmRegistry` does).
   *
   * Only throws {@link NetworkError} directly when every attempt failed
   * to get a response *at all* — a connection error or timeout on every
   * single attempt, meaning there's no status code to hand back.
   */
  get(url: string, options?: RequestOptions): Promise<NetworkResponse>;

  /**
   * Like {@link get}, but consumes the response body chunk-by-chunk
   * instead of buffering it in one shot — this is what enables
   * `onProgress` callbacks and incremental SHA-512 hashing (§9's
   * "download progress" and integrity verification requirements).
   *
   * Retry/backoff only applies to the *connection* phase (before any
   * bytes have streamed) — matching `get()`'s retry semantics for status
   * codes and connection failures. If the connection drops mid-stream
   * after bytes have already arrived, this throws immediately rather
   * than silently retrying (which would either duplicate already-
   * emitted progress/chunks or require complex resumption logic). The
   * caller is expected to handle that failure the same way any other
   * failed download is handled — via the atomic temp-file pattern
   * (ARCHITECTURE.md §11/§12): discard the partial temp file and let
   * the whole operation be retried from scratch.
   */
  downloadStream(url: string, options?: DownloadStreamOptions): Promise<DownloadStreamResult>;
}
