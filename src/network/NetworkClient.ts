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
 
export interface NetworkClient { 
  get(url: string, options?: RequestOptions): Promise<NetworkResponse>;
}
