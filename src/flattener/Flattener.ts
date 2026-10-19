import type { DependencyGraph, PackageNode } from '../graph/index.js';
import { nodeKey } from '../graph/index.js';
import { compare as semverCompare } from '../semver/index.js';
import type { LayoutEntry, LayoutPlan } from './types.js';

const NODE_MODULES = 'node_modules';
const ROOT = 'root';

function firstOrThrow<T>(items: readonly T[], context: string): T {
  const first = items[0];
  if (first === undefined) {
    throw new Error(`internal invariant violated: expected at least one item (${context})`);
  }
  return first;
}

/**
 * Turns a resolved {@link DependencyGraph} into an npm-style
 * hoisted/nested physical layout — see ARCHITECTURE.md §6.1/§14/§16.
 *
 * This is deliberately a SEPARATE step from graph construction (single
 * responsibility): the resolver only decides *which versions* satisfy
 * the dependency graph, never *where they physically live*. That means
 * the same graph could later be flattened differently (e.g. a
 * pnpm-style content-addressable + symlink strategy) without
 * re-resolving anything — a `PnpmStyleFlattener` implementing the same
 * shape would be a drop-in swap.
 *
 * ## Algorithm
 *
 * 1. **Hoisting decision** (one winner per package *name*): for any
 *    name with multiple resolved versions, the version requested by
 *    the SHALLOWEST parent (closest to root) wins the single top-level
 *    `node_modules/<name>` slot. This matches the architecture doc's
 *    own A/B/C example — C@2.x hoists because its requester (A) is a
 *    direct root dependency, while C@1.x's requester (B) is one level
 *    deeper. Ties break on (a) most distinct requesters, then (b)
 *    highest semver version.
 *
 * 2. **Placement** (fixed-point worklist): every non-hoisted version is
 *    nested under `<parent's own resolved path>/node_modules/<name>`
 *    for EACH of its requesting parents. If a parent itself has more
 *    than one physical location (because IT was also non-hoisted with
 *    multiple requesters), the child is replicated under every one of
 *    them — this is what correctly cascades nesting to arbitrary depth,
 *    not just one level. A node's placement can only be computed once
 *    all of its parents' placements are known, so this runs as a
 *    worklist that retries anything still blocked, iterating until
 *    everything resolves.
 *
 * This is a deliberate simplification relative to real npm's full
 * hoisting algorithm, which tries to place a non-hoisted version at the
 * *lowest common ancestor* of all its requesters to minimize
 * duplication. Placing a fresh copy under each individual requester
 * instead is simpler and still fully correct (Node's module resolution
 * finds the right version either way) — it just uses somewhat more
 * disk space in multi-requester conflict cases. Flagged here as a
 * conscious trade-off, not an oversight (see ARCHITECTURE.md §27).
 */
export class Flattener {
  public flatten(graph: DependencyGraph): LayoutPlan {
    const depths = this.computeDepthsFromRoot(graph);
    const byName = this.groupByName(graph);

    const hoistedKeys = new Set<string>();
    for (const versions of byName.values()) {
      const winner = this.pickHoistedVersion(graph, versions, depths);
      hoistedKeys.add(nodeKey(winner.name, winner.version));
    }

    const locations = this.computeLocations(graph, hoistedKeys);

    const entries: LayoutEntry[] = [];
    for (const node of graph.getAllNodes()) {
      const key = nodeKey(node.name, node.version);
      const nodeLocations = locations.get(key) ?? [`${NODE_MODULES}/${node.name}`];
      const isHoisted = hoistedKeys.has(key);
      for (const targetPath of nodeLocations) {
        entries.push({
          nodeKey: key,
          name: node.name,
          version: node.version,
          targetPath,
          hoisted: isHoisted,
        });
      }
    }

    return { entries };
  }

  /** Shortest number of edges from "root" to each node, via BFS. */
  private computeDepthsFromRoot(graph: DependencyGraph): Map<string, number> {
    const depths = new Map<string, number>();
    const queue: string[] = [];

    for (const edge of graph.getOutgoingEdges(ROOT)) {
      if (!depths.has(edge.child)) {
        depths.set(edge.child, 1);
        queue.push(edge.child);
      }
    }

    while (queue.length > 0) {
      const current = queue.shift();
      if (!current) break;
      const currentDepth = depths.get(current) ?? 0;
      for (const edge of graph.getOutgoingEdges(current)) {
        if (!depths.has(edge.child)) {
          depths.set(edge.child, currentDepth + 1);
          queue.push(edge.child);
        }
      }
    }

    return depths;
  }

  private groupByName(graph: DependencyGraph): Map<string, PackageNode[]> {
    const byName = new Map<string, PackageNode[]>();
    for (const node of graph.getAllNodes()) {
      const list = byName.get(node.name) ?? [];
      list.push(node);
      byName.set(node.name, list);
    }
    return byName;
  }

  private pickHoistedVersion(
    graph: DependencyGraph,
    versions: readonly PackageNode[],
    depths: Map<string, number>,
  ): PackageNode {
    if (versions.length === 1) {
      return firstOrThrow(versions, 'single-version group');
    }

    let best = firstOrThrow(versions, 'version group');
    let bestDepth = this.minRequesterDepth(graph, best, depths);
    let bestRequesterCount = this.requesterCount(graph, best);

    for (const candidate of versions.slice(1)) {
      const candidateDepth = this.minRequesterDepth(graph, candidate, depths);
      const candidateRequesterCount = this.requesterCount(graph, candidate);

      const candidateIsBetter =
        candidateDepth < bestDepth ||
        (candidateDepth === bestDepth &&
          (candidateRequesterCount > bestRequesterCount ||
            (candidateRequesterCount === bestRequesterCount &&
              semverCompare(candidate.version, best.version) > 0)));

      if (candidateIsBetter) {
        best = candidate;
        bestDepth = candidateDepth;
        bestRequesterCount = candidateRequesterCount;
      }
    }

    return best;
  }

  private minRequesterDepth(
    graph: DependencyGraph,
    node: PackageNode,
    depths: Map<string, number>,
  ): number {
    const incoming = graph.getIncomingEdges(nodeKey(node.name, node.version));
    let min = Infinity;
    for (const edge of incoming) {
      const parentDepth = edge.parent === ROOT ? 0 : (depths.get(edge.parent) ?? Infinity);
      if (parentDepth < min) min = parentDepth;
    }
    return min;
  }

  private requesterCount(graph: DependencyGraph, node: PackageNode): number {
    const incoming = graph.getIncomingEdges(nodeKey(node.name, node.version));
    return new Set(incoming.map((edge) => edge.parent)).size;
  }

  /**
   * Fixed-point worklist: computes every node's physical location(s).
   * Hoisted nodes are known immediately (one location, top level).
   * Non-hoisted nodes need every requesting parent's location(s) known
   * first, so this repeatedly sweeps the remaining ("pending") nodes,
   * placing whichever ones have become resolvable, until nothing is
   * left or a safety iteration cap is hit.
   */
  private computeLocations(
    graph: DependencyGraph,
    hoistedKeys: Set<string>,
  ): Map<string, string[]> {
    const locations = new Map<string, string[]>();
    const pending = new Set<string>();

    for (const node of graph.getAllNodes()) {
      const key = nodeKey(node.name, node.version);
      if (hoistedKeys.has(key)) {
        locations.set(key, [`${NODE_MODULES}/${node.name}`]);
      } else {
        pending.add(key);
      }
    }

    // Safety cap: in a well-formed graph this loop finishes in at most
    // (longest nesting chain) iterations, far fewer than nodeCount. The
    // cap only matters for a pathological cyclic conflict (two
    // non-hoisted nodes whose placements depend on each other) — see
    // the fallback below.
    const maxIterations = graph.nodeCount + 2;
    for (let iteration = 0; iteration < maxIterations && pending.size > 0; iteration += 1) {
      for (const key of [...pending]) {
        const node = graph.getNode(key);
        if (!node) {
          pending.delete(key);
          continue;
        }

        const parentKeys = new Set(graph.getIncomingEdges(key).map((edge) => edge.parent));
        const resolvedParentLocations: string[] = [];
        let allParentsResolved = true;

        for (const parentKey of parentKeys) {
          if (parentKey === ROOT) {
            resolvedParentLocations.push('');
            continue;
          }
          const parentLocations = locations.get(parentKey);
          if (!parentLocations) {
            allParentsResolved = false;
            break;
          }
          resolvedParentLocations.push(...parentLocations);
        }

        if (!allParentsResolved) continue;

        const nodeLocations = [...new Set(resolvedParentLocations)].map((parentLocation) =>
          parentLocation
            ? `${parentLocation}/${NODE_MODULES}/${node.name}`
            : `${NODE_MODULES}/${node.name}`,
        );
        locations.set(key, nodeLocations);
        pending.delete(key);
      }
    }

    // Best-effort fallback for the pathological case above — never hang,
    // never crash; just place anything still unresolved at a top-level
    // path derived from its own name, which is a reasonable fallback.
    for (const key of pending) {
      const node = graph.getNode(key);
      if (node) locations.set(key, [`${NODE_MODULES}/${node.name}`]);
    }

    return locations;
  }
}
