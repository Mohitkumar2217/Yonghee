 
export interface LayoutEntry {
  readonly nodeKey: string; // "name@version"
  readonly name: string;
  readonly version: string; 
  readonly targetPath: string; 
  readonly hoisted: boolean;
}
 
export interface LayoutPlan {
  readonly entries: readonly LayoutEntry[];
}
