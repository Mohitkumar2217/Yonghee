 
export type DependencyType = 'prod' | 'dev' | 'optional' | 'peer';
 
export interface PackageNode {
  readonly name: string;
  readonly version: string;
  readonly integrity: string;
  readonly resolvedURL: string;
  readonly devOnly: boolean;
}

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
