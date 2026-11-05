import * as path from 'node:path';

import type { FileSystem } from '../filesystem/index.js';
import type { PackageManifest } from '../manifest/index.js';

export type InstalledDependencyType = 'prod' | 'dev' | 'optional';

export interface InstalledNode {
  name: string;
  /** Installed version, or undefined when the package is missing from disk. */
  version: string | undefined;
  requestedRange: string;
  dependencyType: InstalledDependencyType;
  /** `circular`: already an ancestor of this node, so not expanded again. */
  status: 'ok' | 'missing' | 'circular';
  children: InstalledNode[];
}

export interface InstalledTree {
  name: string;
  version: string;
  children: InstalledNode[];
}

interface DependencyRequest {
  name: string;
  range: string;
  type: InstalledDependencyType;
}

interface InstalledPackageJson {
  version: string | undefined;
  dependencies: Record<string, string>;
  optionalDependencies: Record<string, string>;
}

function stringRecord(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null) return {};
  const result: Record<string, string> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (typeof val === 'string') result[key] = val;
  }
  return result;
}

/** The package location that "contains" this one, i.e. the next place Node searches upward. */
function parentLocation(location: string): string {
  const segments = location.split('/');
  return segments.slice(0, segments.lastIndexOf('node_modules')).join('/');
}

/**
 * Builds the dependency tree of what is ACTUALLY on disk (as `npm ls`
 * does), not what a lockfile says should be there. For each dependency
 * it applies Node's own resolution rule: look in the requesting
 * package's `node_modules`, then walk up through each enclosing
 * `node_modules`. That makes nested (non-hoisted) copies show up under
 * the package that really uses them.
 *
 * `depth` 0 lists only the project's direct dependencies; each extra
 * level expands one more layer. Missing packages are reported (not
 * thrown), except missing optional dependencies, which are normal.
 */
export async function buildInstalledTree(
  fileSystem: FileSystem,
  projectRoot: string,
  manifest: PackageManifest,
  depth: number,
): Promise<InstalledTree> {
  const absolute = (location: string): string =>
    path.join(projectRoot, ...(location === '' ? [] : location.split('/')));

  const readPackageJson = async (location: string): Promise<InstalledPackageJson | undefined> => {
    const file = path.join(absolute(location), 'package.json');
    if (!(await fileSystem.exists(file))) return undefined;
    try {
      const parsed: unknown = JSON.parse((await fileSystem.readFile(file)).toString('utf8'));
      if (typeof parsed !== 'object' || parsed === null) return undefined;
      const obj = parsed as Record<string, unknown>;
      return {
        version: typeof obj['version'] === 'string' ? obj['version'] : undefined,
        dependencies: stringRecord(obj['dependencies']),
        optionalDependencies: stringRecord(obj['optionalDependencies']),
      };
    } catch {
      return undefined;
    }
  };

  const locate = async (fromLocation: string, name: string): Promise<string | undefined> => {
    let dir = fromLocation;
    for (;;) {
      const candidate = dir === '' ? `node_modules/${name}` : `${dir}/node_modules/${name}`;
      if (await fileSystem.exists(path.join(absolute(candidate), 'package.json'))) return candidate;
      if (dir === '') return undefined;
      dir = parentLocation(dir);
    }
  };

  const expand = async (
    requests: DependencyRequest[],
    fromLocation: string,
    ancestors: readonly string[],
    levelsLeft: number,
  ): Promise<InstalledNode[]> => {
    const nodes: InstalledNode[] = [];

    for (const request of [...requests].sort((a, b) => a.name.localeCompare(b.name))) {
      const location = await locate(fromLocation, request.name);
      const installed = location !== undefined ? await readPackageJson(location) : undefined;

      if (location === undefined || installed === undefined) {
        if (request.type === 'optional') continue;
        nodes.push({
          name: request.name,
          version: undefined,
          requestedRange: request.range,
          dependencyType: request.type,
          status: 'missing',
          children: [],
        });
        continue;
      }

      const circular = ancestors.includes(location);
      const children =
        circular || levelsLeft <= 0
          ? []
          : await expand(
              [
                ...Object.entries(installed.dependencies).map(([name, range]) => ({
                  name,
                  range,
                  type: 'prod' as const,
                })),
                ...Object.entries(installed.optionalDependencies).map(([name, range]) => ({
                  name,
                  range,
                  type: 'optional' as const,
                })),
              ],
              location,
              [...ancestors, location],
              levelsLeft - 1,
            );

      nodes.push({
        name: request.name,
        version: installed.version,
        requestedRange: request.range,
        dependencyType: request.type,
        status: circular ? 'circular' : 'ok',
        children,
      });
    }

    return nodes;
  };

  const rootRequests: DependencyRequest[] = [
    ...Object.entries(manifest.dependencies).map(([name, range]) => ({
      name,
      range,
      type: 'prod' as const,
    })),
    ...Object.entries(manifest.devDependencies).map(([name, range]) => ({
      name,
      range,
      type: 'dev' as const,
    })),
    ...Object.entries(manifest.optionalDependencies).map(([name, range]) => ({
      name,
      range,
      type: 'optional' as const,
    })),
  ];

  return {
    name: manifest.name,
    version: manifest.version,
    children: await expand(rootRequests, '', [], depth),
  };
}
