import type { DependencyType } from '../graph/index.js';
 
export interface WorkItem {
  readonly name: string;
  readonly range: string;
  /** "root" for the project's own direct dependencies, or a node key (`name@version`) for transitive ones. */
  readonly parent: string;
  readonly type: DependencyType;
}
