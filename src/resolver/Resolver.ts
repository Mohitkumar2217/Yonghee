import { PackageNotFoundError, VersionResolutionError } from '../errors/index.js';
import type { DependencyType } from '../graph/index.js';
import { DependencyGraph, nodeKey } from '../graph/index.js';
import type { Logger } from '../logging/index.js';
import type { PackageManifest } from '../manifest/index.js';
import type { PackageMetadata, Registry } from '../registry/index.js';
import { maxSatisfying, satisfies } from '../semver/index.js';
import type { WorkItem } from './types.js';

interface RawNodeData {
  readonly name: string;
  readonly version: string;
  readonly integrity: string;
  readonly resolvedURL: string;
}

interface RawEdge {
  readonly parent: string;
  readonly child: string;
  readonly requestedRange: string;
  readonly dependencyType: DependencyType;
}

/** Best-effort dependency types: an unresolvable one is logged and skipped, never a fatal error. */
function isBestEffort(type: DependencyType): boolean {
  return type === 'optional' || type === 'peer';
}

function firstOrThrow<T>(items: readonly T[], context: string): T {
  const first = items[0];
  if (first === undefined) {
    throw new Error(`internal invariant violated: expected at least one item (${context})`);
  }
  return first;
}

interface ResolutionContext {
  readonly metadataCache: Map<string, PackageMetadata>;
  readonly rawNodes: Map<string, RawNodeData>;
  readonly rawEdges: RawEdge[];
  readonly versionsByName: Map<string, Set<string>>;
  readonly visitedForExpansion: Set<string>;
  readonly queue: WorkItem[];
}

interface DependencyLists {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
} 
export class Resolver {
  public constructor(
    private readonly registry: Registry,
    private readonly logger: Logger,
  ) {}

  public async resolve(manifest: PackageManifest): Promise<DependencyGraph> {
    const ctx: ResolutionContext = {
      metadataCache: new Map(),
      rawNodes: new Map(),
      rawEdges: [],
      versionsByName: new Map(),
      visitedForExpansion: new Set(),
      queue: this.seedRootWorkItems(manifest),
    };

    while (ctx.queue.length > 0) {
      const item = ctx.queue.shift();
      if (!item) break;
      await this.processItem(item, ctx);
    }

    return this.finalize(ctx.rawNodes, ctx.rawEdges);
  }

  private seedRootWorkItems(manifest: PackageManifest): WorkItem[] {
    const items: WorkItem[] = [];
    for (const [name, range] of Object.entries(manifest.dependencies)) {
      items.push({ name, range, parent: 'root', type: 'prod' });
    }
    for (const [name, range] of Object.entries(manifest.devDependencies)) {
      items.push({ name, range, parent: 'root', type: 'dev' });
    }
    for (const [name, range] of Object.entries(manifest.optionalDependencies)) {
      items.push({ name, range, parent: 'root', type: 'optional' });
    }
    // Root's own peerDependencies (rare — meaningful when THIS package
    // is published and depended on by others) don't apply during its
    // own install, so they're intentionally not seeded here.
    return items;
  }

  private async getMetadata(
    name: string,
    cache: Map<string, PackageMetadata>,
  ): Promise<PackageMetadata> {
    const cached = cache.get(name);
    if (cached) return cached;
    const metadata = await this.registry.getPackageMetadata(name);
    cache.set(name, metadata);
    return metadata;
  }

  private async processItem(item: WorkItem, ctx: ResolutionContext): Promise<void> {
    let metadata: PackageMetadata;
    try {
      metadata = await this.getMetadata(item.name, ctx.metadataCache);
    } catch (error) {
      if (isBestEffort(item.type) && error instanceof PackageNotFoundError) {
        this.logger.warn(`${item.type} dependency "${item.name}" not found in registry, skipping`, {
          packageName: item.name,
          requestedBy: item.parent,
          dependencyType: item.type,
        });
        return;
      }
      throw error;
    }

    const availableVersions = Object.keys(metadata.versions);
    const chosen = this.selectVersion(item, availableVersions, ctx.versionsByName);
    if (!chosen) return; // best-effort dependency that couldn't be satisfied — already logged

    const { version: chosenVersion, isNewNode } = chosen;
    const key = nodeKey(item.name, chosenVersion);
    const versionMetadata = metadata.versions[chosenVersion];
    if (!versionMetadata) {
      // Unreachable in practice: chosenVersion always comes from either
      // `availableVersions` (straight from this same metadata response)
      // or an already-resolved node whose version came from it too.
      throw new VersionResolutionError(item.name, item.range, availableVersions);
    }

    if (isNewNode) {
      ctx.rawNodes.set(key, {
        name: item.name,
        version: chosenVersion,
        integrity: versionMetadata.dist.integrity,
        resolvedURL: versionMetadata.dist.tarball,
      });
      const set = ctx.versionsByName.get(item.name) ?? new Set<string>();
      set.add(chosenVersion);
      ctx.versionsByName.set(item.name, set);
    }

    ctx.rawEdges.push({
      parent: item.parent,
      child: key,
      requestedRange: item.range,
      dependencyType: item.type,
    });

    if (!ctx.visitedForExpansion.has(key)) {
      ctx.visitedForExpansion.add(key);
      this.enqueueDependenciesOf(key, versionMetadata, ctx.queue);
    }
  }

  /**
   * Picks a version for `item`, applying dedup and conflict rules
   * (§5.3/§5.4). Returns `undefined` (having already logged a warning)
   * for a best-effort (optional/peer) dependency that can't be
   * satisfied — never throws for those.
   */
  private selectVersion(
    item: WorkItem,
    availableVersions: readonly string[],
    versionsByName: Map<string, Set<string>>,
  ): { version: string; isNewNode: boolean } | undefined {
    const existingVersions = versionsByName.get(item.name);

    if (item.type === 'peer' && existingVersions && existingVersions.size > 0) {
      // Peer deps are never silently duplicated (§5.4): always reuse
      // whatever version of this package is already in the graph,
      // warning (not erroring) if it doesn't actually satisfy the range.
      const versionsArray = [...existingVersions];
      const satisfyingVersion = versionsArray.find((v) => satisfies(v, item.range));
      const reusedVersion =
        satisfyingVersion ?? firstOrThrow(versionsArray, 'existingVersions for peer dedup');

      if (!satisfyingVersion) {
        this.logger.warn(
          `peer dependency conflict: "${item.parent}" requires "${item.name}@${item.range}", ` +
            `but "${reusedVersion}" is already installed and cannot be shared`,
          {
            packageName: item.name,
            requestedRange: item.range,
            installedVersion: reusedVersion,
            requestedBy: item.parent,
          },
        );
      }

      return { version: reusedVersion, isNewNode: false };
    }

    if (existingVersions) {
      const dedupVersion = [...existingVersions].find((v) => satisfies(v, item.range));
      if (dedupVersion) {
        return { version: dedupVersion, isNewNode: false };
      }
    }

    const picked = maxSatisfying(availableVersions, item.range);
    if (!picked) {
      if (isBestEffort(item.type)) {
        this.logger.warn(
          `${item.type} dependency "${item.name}@${item.range}" could not be satisfied, skipping`,
          { packageName: item.name, range: item.range, availableVersions },
        );
        return undefined;
      }
      throw new VersionResolutionError(item.name, item.range, availableVersions);
    }

    return { version: picked, isNewNode: true };
  }

  private enqueueDependenciesOf(
    parentKey: string,
    versionMetadata: DependencyLists,
    queue: WorkItem[],
  ): void {
    for (const [depName, depRange] of Object.entries(versionMetadata.dependencies ?? {})) {
      queue.push({ name: depName, range: depRange, parent: parentKey, type: 'prod' });
    }
    for (const [depName, depRange] of Object.entries(versionMetadata.optionalDependencies ?? {})) {
      queue.push({ name: depName, range: depRange, parent: parentKey, type: 'optional' });
    }
    for (const [depName, depRange] of Object.entries(versionMetadata.peerDependencies ?? {})) {
      queue.push({ name: depName, range: depRange, parent: parentKey, type: 'peer' });
    }
    // Transitive devDependencies are intentionally never installed —
    // only the ROOT manifest's own devDependencies matter, matching
    // real npm behavior. See seedRootWorkItems.
  }

  /**
   * Computes `devOnly` for every node and builds the final graph.
   * A node is devOnly only if EVERY path from root to it passes through
   * a root-level 'dev' edge. Since transitive devDependencies are never
   * expanded (enqueueDependenciesOf never emits 'dev'-typed edges),
   * 'dev' edges only ever originate at "root" — which keeps this
   * reachability computation a simple one: walk every non-dev edge
   * reachable from root, and anything not reached that way is devOnly.
   */
  private finalize(rawNodes: Map<string, RawNodeData>, rawEdges: RawEdge[]): DependencyGraph {
    const edgesByParent = new Map<string, RawEdge[]>();
    for (const edge of rawEdges) {
      const list = edgesByParent.get(edge.parent) ?? [];
      list.push(edge);
      edgesByParent.set(edge.parent, list);
    }

    const nonDevReachable = new Set<string>();
    const stack: string[] = [];
    for (const edge of edgesByParent.get('root') ?? []) {
      if (edge.dependencyType !== 'dev') stack.push(edge.child);
    }
    while (stack.length > 0) {
      const key = stack.pop();
      if (!key || nonDevReachable.has(key)) continue;
      nonDevReachable.add(key);
      for (const edge of edgesByParent.get(key) ?? []) {
        stack.push(edge.child);
      }
    }

    const graph = new DependencyGraph();
    for (const [key, data] of rawNodes) {
      graph.addNode({
        name: data.name,
        version: data.version,
        integrity: data.integrity,
        resolvedURL: data.resolvedURL,
        devOnly: !nonDevReachable.has(key),
      });
    }
    for (const edge of rawEdges) {
      graph.addEdge(edge);
    }

    return graph;
  }
}
