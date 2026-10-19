import { createHash } from 'node:crypto';

import type {
  DownloadStreamOptions,
  DownloadStreamResult,
  NetworkClient,
  NetworkResponse,
  RequestOptions,
} from './NetworkClient.js';

export type FakeNetworkHandler = (
  url: string,
  options: RequestOptions,
) => NetworkResponse | Promise<NetworkResponse>;

/**
 * In-memory {@link NetworkClient} for tests. Two ways to use it:
 *
 *  - `respondWith(url, response)` — canned response for an exact URL.
 *  - `handler` (constructor option) — a function for anything more
 *    dynamic (simulating failures, delays, pattern matching on the URL).
 *
 * Every call is recorded in `requestLog`, so tests can assert on call
 * counts the same way {@link FakeRegistry.metadataRequestLog} works.
 */
export class FakeNetworkClient implements NetworkClient {
  private readonly responses = new Map<string, NetworkResponse>();
  private readonly handler: FakeNetworkHandler | undefined;

  public readonly requestLog: string[] = [];

  public constructor(handler?: FakeNetworkHandler) {
    this.handler = handler;
  }

  public respondWith(url: string, response: NetworkResponse): void {
    this.responses.set(url, response);
  }

  public async get(url: string, options: RequestOptions = {}): Promise<NetworkResponse> {
    this.requestLog.push(url);

    const canned = this.responses.get(url);
    if (canned) return canned;

    if (this.handler) return this.handler(url, options);

    return { status: 404, headers: {}, body: Buffer.alloc(0) };
  }

  public requestCountFor(url: string): number {
    return this.requestLog.filter((entry) => entry === url).length;
  }

  /**
   * Fake streaming download: internally reuses `get()` (so canned
   * responses and request logging work the same way), then computes
   * integrity over the full buffered body. This fake doesn't need to
   * simulate genuine chunk-by-chunk delivery — tests that specifically
   * exercise streaming/progress behavior target `NodeNetworkClient`
   * directly instead.
   */
  public async downloadStream(
    url: string,
    options: DownloadStreamOptions = {},
  ): Promise<DownloadStreamResult> {
    const response = await this.get(url, options);
    const integrity =
      response.body.length > 0
        ? `sha512-${createHash('sha512').update(response.body).digest('base64')}`
        : '';
    options.onProgress?.(response.body.length, response.body.length);
    return { ...response, integrity };
  }
}
