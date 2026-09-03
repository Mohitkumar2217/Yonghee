export type { PackageMetadata, VersionMetadata, DistInfo } from './types.js';
export type { Registry } from './Registry.js';
export { FakeRegistry } from './FakeRegistry.js';
export type { FakeRegistryOptions } from './FakeRegistry.js';
export { NpmRegistry } from './NpmRegistry.js';
export type { NpmRegistryOptions } from './NpmRegistry.js';
export { mapNpmResponseToPackageMetadata, packageMetadataUrl } from './npmResponseMapper.js';
export {
  buildPackageMetadata,
  buildConflictScenarioFixtures,
  buildLinearChainFixtures,
  buildCircularFixtures,
  buildPeerDependencyFixtures,
} from './fixtures.js';
