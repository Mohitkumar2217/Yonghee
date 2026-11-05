import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

import { buildFixtureTarball } from '../core/testHelpers.js';
import type { FixturePackage } from '../core/testHelpers.js';
import { computeSha512Integrity } from '../security/index.js';

export interface LocalRegistry {
  /** Base URL, e.g. http://127.0.0.1:54321 */
  url: string;
  /** Every request path received, in order (metadata and tarballs). */
  requests: string[];
  /** Tarball requests only. */
  tarballRequests(): string[];
  /** Serve different bytes for this tarball file name (e.g. "alpha-1.0.0.tgz") than its metadata promises. */
  tamper(fileName: string): void;
  close(): Promise<void>;
}

/**
 * A tiny deterministic stand-in for the npm registry, speaking the same
 * HTTP shape yonghee uses against the real one (ARCHITECTURE.md §21):
 *
 *   GET /<name>                    -> package metadata JSON
 *   GET /tarballs/<name>-<v>.tgz   -> tarball bytes
 *
 * Tarballs are real archives; each version's advertised integrity is the
 * true SHA-512 of its bytes, so the whole pipeline runs for real —
 * network, retry client, cache, extraction — with no internet needed.
 */
export async function startLocalRegistry(packages: FixturePackage[]): Promise<LocalRegistry> {
  const tarballs = new Map<string, Buffer>();
  const tampered = new Set<string>();
  const requests: string[] = [];
  let baseUrl = '';

  const metadataFor = (pkg: FixturePackage): string => {
    const versions: Record<string, unknown> = {};
    for (const { version, dependencies } of pkg.versions) {
      const fileName = `${pkg.name}-${version}.tgz`;
      const tarball = tarballs.get(fileName);
      versions[version] = {
        name: pkg.name,
        version,
        ...(dependencies ? { dependencies } : {}),
        dist: {
          tarball: `${baseUrl}/tarballs/${fileName}`,
          integrity: tarball ? computeSha512Integrity(tarball) : '',
        },
      };
    }
    const latest = pkg.versions[pkg.versions.length - 1]?.version;
    return JSON.stringify({ name: pkg.name, 'dist-tags': { latest }, versions });
  };

  for (const pkg of packages) {
    for (const { version, dependencies } of pkg.versions) {
      tarballs.set(
        `${pkg.name}-${version}.tgz`,
        buildFixtureTarball(pkg.name, version, dependencies),
      );
    }
  }

  const server = http.createServer((request, response) => {
    const requestPath = (request.url ?? '/').split('?')[0] ?? '/';
    requests.push(requestPath);

    if (requestPath.startsWith('/tarballs/')) {
      const fileName = decodeURIComponent(requestPath.slice('/tarballs/'.length));
      const bytes = tarballs.get(fileName);
      if (!bytes) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { 'content-type': 'application/octet-stream' });
      response.end(
        tampered.has(fileName) ? Buffer.from('these are not the bytes you were promised') : bytes,
      );
      return;
    }

    const name = decodeURIComponent(requestPath.slice(1));
    const pkg = packages.find((candidate) => candidate.name === name);
    if (!pkg) {
      response.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"Not found"}');
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' }).end(metadataFor(pkg));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url: baseUrl,
    requests,
    tarballRequests: () => requests.filter((r) => r.startsWith('/tarballs/')),
    tamper: (fileName) => {
      tampered.add(fileName);
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
