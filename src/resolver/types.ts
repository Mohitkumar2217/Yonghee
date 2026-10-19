import type { DependencyType } from '../graph/index.js';

/**
 * One unit of resolution work: "some parent requests `name` at `range`,
 * as a dependency of type `type`". See ARCHITECTURE.md §5.2.
 */
export interface WorkItem {
  readonly name: string;
  readonly range: string;
  /** "root" for the project's own direct dependencies, or a node key (`name@version`) for transitive ones. */
  readonly parent: string;
  readonly type: DependencyType;
}
