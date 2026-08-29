import type { NetworkClient, NetworkResponse, RequestOptions } from './NetworkClient.js';

export type FakeNetworkHandler = (
  url: string,
  options: RequestOptions,
) => NetworkResponse | Promise<NetworkResponse>;
 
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
}
