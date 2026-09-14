/** Options controlling a single network request. */
export interface RequestOptions { 
  timeoutMs?: number; 
  signal?: AbortSignal;
}

export interface NetworkResponse {
  status: number;
  headers: Readonly<Record<string, string>>;
  body: Buffer;
}

export interface DownloadStreamOptions extends RequestOptions { 
  onProgress?: (receivedBytes: number, totalBytes: number | null) => void;
}

export interface DownloadStreamResult {
  status: number;
  headers: Readonly<Record<string, string>>;
  body: Buffer; 
  integrity: string;
}
 
export interface NetworkClient { 
  get(url: string, options?: RequestOptions): Promise<NetworkResponse>; 
  downloadStream(url: string, options?: DownloadStreamOptions): Promise<DownloadStreamResult>;
}
