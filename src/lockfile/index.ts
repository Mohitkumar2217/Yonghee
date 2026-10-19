export type { LockfileData, LockfilePackageEntry } from './types.js';
export { CURRENT_LOCKFILE_VERSION } from './types.js';
export { computeManifestHash, canonicalStringify } from './manifestHash.js';
export { generateLockfile, isLockfileStale, reconcileLockfile } from './generate.js';
export type { ReconcileResult } from './generate.js';
export { LockfileReader, validateLockfile } from './LockfileReader.js';
export { LockfileWriter } from './LockfileWriter.js';
