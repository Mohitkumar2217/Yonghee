import type { DependencyGraph } from '../graph/index.js';
import { nodeKey } from '../graph/index.js';
import type { PackageManifest } from '../manifest/index.js';
import { computeManifestHash } from './manifestHash.js';
import type { LockfileData, LockfilePackageEntry } from './types.js';
import { CURRENT_LOCKFILE_VERSION } from './types.js';

/** Builds a fresh lockfile describing exactly what `graph` resolved. */
export function generateLockfile(graph: DependencyGraph, manifest: PackageManifest): LockfileData {
  const packages: Record<string, LockfilePackageEntry> = {};

  for (const node of graph.getAllNodes()) {
    const key = nodeKey(node.name, node.version);
    const dependencies: Record<string, string> = {};
    const optionalDependencies: Record<string, string> = {};
    const peerDependencies: Record<string, string> = {};

    for (const edge of graph.getOutgoingEdges(key)) {
      const child = graph.getNode(edge.child);
      if (!child) continue;
      if (edge.dependencyType === 'prod') dependencies[child.name] = edge.requestedRange;
      else if (edge.dependencyType === 'optional')
        optionalDependencies[child.name] = edge.requestedRange;
      else if (edge.dependencyType === 'peer') peerDependencies[child.name] = edge.requestedRange;
    }

    packages[key] = {
      version: node.version,
      resolved: node.resolvedURL,
      integrity: node.integrity,
      ...(Object.keys(dependencies).length > 0 ? { dependencies } : {}),
      ...(Object.keys(optionalDependencies).length > 0 ? { optionalDependencies } : {}),
      ...(Object.keys(peerDependencies).length > 0 ? { peerDependencies } : {}),
      ...(node.devOnly ? { dev: true } : {}),
    };
  }

  const dependencyTree: Record<string, string> = {};
  for (const edge of graph.getOutgoingEdges('root')) {
    const child = graph.getNode(edge.child);
    if (child) dependencyTree[child.name] = edge.child;
  }

  return {
    lockfileVersion: CURRENT_LOCKFILE_VERSION,
    rootManifestHash: computeManifestHash(manifest),
    packages,
    dependencyTree,
  };
}

/** True if package.json's dependency fields changed since this lockfile was written. */
export function isLockfileStale(lockfile: LockfileData, manifest: PackageManifest): boolean {
  return lockfile.rootManifestHash !== computeManifestHash(manifest);
}

export interface ReconcileResult {
  /** The lockfile to persist (after a successful install). */
  lockfile: LockfileData;
  /** No prior lockfile existed. */
  isNew: boolean;
  /** A prior lockfile existed but the manifest changed since. */
  isStale: boolean;
}

/**
 * Produces the lockfile to write after a successful resolve + install.
 *
 * Current scope, stated plainly: this always regenerates from the
 * fresh resolution, so the lockfile is always correct and
 * reproducible. It does NOT yet feed old lock entries back into the
 * Resolver to skip re-resolution of unchanged subtrees (ARCHITECTURE.md
 * §7's "hybrid" install). That optimization needs Resolver integration
 * and is deferred; the staleness signal returned here is what the
 * install command will use to decide when it becomes possible.
 */
export function reconcileLockfile(
  existing: LockfileData | null,
  graph: DependencyGraph,
  manifest: PackageManifest,
): ReconcileResult {
  const lockfile = generateLockfile(graph, manifest);
  if (!existing) return { lockfile, isNew: true, isStale: false };
  return {
    lockfile,
    isNew: false,
    isStale: existing.rootManifestHash !== lockfile.rootManifestHash,
  };
}
