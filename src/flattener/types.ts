/**
 * Where one resolved package version should physically live under
 * `node_modules`. See ARCHITECTURE.md §6.1/§16.
 */
export interface LayoutEntry {
  readonly nodeKey: string; // "name@version"
  readonly name: string;
  readonly version: string;
  /**
   * Path relative to the project root, using forward slashes regardless
   * of platform (the Installer converts to the real OS separator when
   * it materializes this onto disk). E.g. "node_modules/express" or
   * "node_modules/body-parser/node_modules/debug".
   */
  readonly targetPath: string;
  /** True if this is the single top-level ("hoisted") copy for its package name. */
  readonly hoisted: boolean;
}

/**
 * The full physical layout for a resolved graph. A single package
 * version can appear in MORE THAN ONE entry — if it's nested under
 * multiple different non-hoisted parents, each gets its own physical
 * copy (see the Flattener's class doc comment for why).
 */
export interface LayoutPlan {
  readonly entries: readonly LayoutEntry[];
}
