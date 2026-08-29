export type { PackageMetadata, VersionMetadata, DistInfo } from './types.js';
export type { Registry } from './Registry.js';
export { FakeRegistry } from './FakeRegistry.js';
export type { FakeRegistryOptions } from './FakeRegistry.js';
export {
  buildPackageMetadata,
  buildConflictScenarioFixtures,
  buildLinearChainFixtures,
  buildCircularFixtures,
  buildPeerDependencyFixtures,
} from './fixtures.js';
