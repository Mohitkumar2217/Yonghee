/**
 * The dependency-relationship type an edge represents. Mirrors the four
 * dependency fields a package.json / registry manifest can declare.
 * See ARCHITECTURE.md §6 and §5.4 (peer deps are handled specially —
 * they are never silently duplicated the way prod/dev/optional deps are).
 */
export type DependencyType = 'prod' | 'dev' | 'optional' | 'peer';

/**
 * A single resolved package version in the dependency graph.
 *
 * Nodes are uniquely keyed by `name@version` (see {@link nodeKey}) — the
 * same package name can have multiple PackageNode instances in one graph
 * if version conflicts require nested/duplicated installs (§5.4).
 */
export interface PackageNode {
  readonly name: string;
  readonly version: string;

  /** Integrity hash (e.g. "sha512-...") once known from registry metadata. Empty until resolved. */
  readonly integrity: string;

  /** Tarball download URL once known from registry metadata. Empty until resolved. */
  readonly resolvedURL: string;

  /**
   * True if this node is reachable from the root manifest *only* through
   * devDependencies — used later to exclude dev-only subtrees from
   * production installs (`--production`).
   */
  readonly devOnly: boolean;
}

/**
 * A directed relationship from a requester to a resolved package version.
 *
 * `parent` is `"root"` for the project's own direct dependencies, or a
 * node key (`name@version`) for transitive dependencies requested by
 * another resolved package.
 */
export interface DependencyEdge {
  readonly parent: string; // "root" | nodeKey
  readonly child: string; // nodeKey
  readonly requestedRange: string;
  readonly dependencyType: DependencyType;
}

/** The unique key a node is stored/looked-up under: `"name@version"`. */
export function nodeKey(name: string, version: string): string {
  return `${name}@${version}`;
}
