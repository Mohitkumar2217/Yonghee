import type { DependencyEdge, PackageNode } from './types.js';
import { nodeKey } from './types.js';
 
export class DependencyGraph {
  private readonly nodes = new Map<string, PackageNode>();
  private readonly edgesByParent = new Map<string, DependencyEdge[]>();
  private readonly edgesByChild = new Map<string, DependencyEdge[]>();
 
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
