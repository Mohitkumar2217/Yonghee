import { ManifestError } from '../errors/index.js';
import { isValidPackageName } from '../manifest/index.js';
import { isValidRange } from '../semver/index.js';

export interface PackageSpec {
  name: string;
  /** Undefined when the user gave a bare name ("express"), meaning "latest". */
  range: string | undefined;
}

/**
 * Parses `express`, `express@^4.0.0`, `@types/node`, `@types/node@20`.
 * The `@` that separates name from range is the LAST one, but never the
 * leading `@` of a scope.
 */
export function parsePackageSpec(spec: string): PackageSpec {
  const separatorIndex = spec.lastIndexOf('@');
  const hasRange = separatorIndex > 0;
  const name = hasRange ? spec.slice(0, separatorIndex) : spec;
  const range = hasRange ? spec.slice(separatorIndex + 1) : undefined;

  if (!isValidPackageName(name)) {
    throw new ManifestError(`"${spec}" is not a valid package name`);
  }
  if (range !== undefined && (range.length === 0 || !isValidRange(range))) {
    throw new ManifestError(`"${range}" is not a valid version or range (in "${spec}")`);
  }
  return { name, range };
}
