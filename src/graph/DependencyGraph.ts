import type { DependencyEdge, PackageNode } from './types.js';
import { nodeKey } from './types.js';

/**
 * The resolved dependency graph: a set of {@link PackageNode}s (unique by
 * `name@version`) connected by {@link DependencyEdge}s.
 *
 * This is a pure, in-memory data structure — no I/O, no knowledge of the
 * registry or filesystem (see ARCHITECTURE.md §6). It is *not* a tree:
 * many parents can point at the same child node (deduplication), and
 * cycles are legal (A depends on B depends on A is valid in the real
 * npm ecosystem). Building and walking the graph — the actual resolution
 * algorithm — lives in `resolver/`, not here.
 *
 * The graph is treated as immutable once resolution is complete: the
 * installer reads it but never mutates it (§6), which keeps "what we
 * resolved" and "what we're installing" independently auditable.
 */
export class DependencyGraph {
  private readonly nodes = new Map<string, PackageNode>();
  private readonly edgesByParent = new Map<string, DependencyEdge[]>();
  private readonly edgesByChild = new Map<string, DependencyEdge[]>();

  /**
   * Adds a node if its key (`name@version`) isn't already present.
   * Returns the node now stored under that key — either the one just
   * added, or the pre-existing one if this was a duplicate. This is the
   * dedup behavior the resolver relies on (ARCHITECTURE.md §5.3): asking
   * to add an already-resolved version is a no-op that hands back the
   * shared instance, not an error.
   */
  public addNode(node: PackageNode): PackageNode {
    const key = nodeKey(node.name, node.version);
    const existing = this.nodes.get(key);
    if (existing) return existing;
    this.nodes.set(key, node);
    return node;
  }

  public getNode(key: string): PackageNode | undefined {
    return this.nodes.get(key);
  }

  public hasNode(key: string): boolean {
    return this.nodes.has(key);
  }

  /**
   * Adds a directed edge from `edge.parent` to `edge.child`. Exact
   * duplicate edges (identical parent, child, range, and dependency
   * type) are silently ignored — this happens naturally when the same
   * dependency is re-declared identically during graph construction and
   * should not create redundant entries.
   *
   * Does not validate that `edge.child` refers to an existing node —
   * callers (the resolver) are expected to add the node first. This
   * keeps the graph a dumb, predictable store rather than one that
   * second-guesses call order.
   */
  public addEdge(edge: DependencyEdge): void {
    const outgoing = this.edgesByParent.get(edge.parent) ?? [];
    const isDuplicate = outgoing.some(
      (existing) =>
        existing.child === edge.child &&
        existing.requestedRange === edge.requestedRange &&
        existing.dependencyType === edge.dependencyType,
    );
    if (isDuplicate) return;

    outgoing.push(edge);
    this.edgesByParent.set(edge.parent, outgoing);

    const incoming = this.edgesByChild.get(edge.child) ?? [];
    incoming.push(edge);
    this.edgesByChild.set(edge.child, incoming);
  }

  /** Edges where `parent` is the requester — i.e. what this node (or "root") directly depends on. */
  public getOutgoingEdges(parent: string): readonly DependencyEdge[] {
    return this.edgesByParent.get(parent) ?? [];
  }

  /** Edges where `child` is the target — i.e. everything that requested this node. */
  public getIncomingEdges(child: string): readonly DependencyEdge[] {
    return this.edgesByChild.get(child) ?? [];
  }

  public getAllNodes(): readonly PackageNode[] {
    return [...this.nodes.values()];
  }

  public getAllEdges(): readonly DependencyEdge[] {
    return [...this.edgesByParent.values()].flat();
  }

  public get nodeCount(): number {
    return this.nodes.size;
  }

  public get edgeCount(): number {
    let total = 0;
    for (const edges of this.edgesByParent.values()) total += edges.length;
    return total;
  }
}
