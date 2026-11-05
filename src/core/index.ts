export { PackageManager, diffLockfiles } from './PackageManager.js';
export type {
  PackageManagerDeps,
  InstallOptions,
  InstallSummary,
  UpdateSummary,
  UninstallSummary,
  InfoResult,
  VersionChange,
  AddedPackage,
} from './PackageManager.js';
export type { ScriptRunner, ScriptRunOptions } from './ScriptRunner.js';
export { NodeScriptRunner } from './NodeScriptRunner.js';
export { FakeScriptRunner } from './FakeScriptRunner.js';
export type { ScriptCall } from './FakeScriptRunner.js';
export { quoteShellArg } from './shellQuote.js';
export { pruneNodeModules } from './prune.js';
export { buildInstalledTree } from './installedTree.js';
export type { InstalledTree, InstalledNode, InstalledDependencyType } from './installedTree.js';
export { parsePackageSpec } from './packageSpec.js';
export type { PackageSpec } from './packageSpec.js';
