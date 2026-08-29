 
import * as semverLib from 'semver';

/** A single, fully-specified version, e.g. "5.1.0" or "2.0.0-beta.1". */
export type Version = string;

/** A range expression, e.g. "^5.0.0", "~1.2.3", ">=1.0.0 <2.0.0", "*". */
export type Range = string;
 
export function satisfies(version: Version, range: Range): boolean {
  return semverLib.satisfies(version, range, { includePrerelease: false });
}
 
export function maxSatisfying(versions: readonly Version[], range: Range): Version | null {
  return semverLib.maxSatisfying([...versions], range, { includePrerelease: false });
}
 
export function compare(a: Version, b: Version): number {
  return semverLib.compare(a, b);
}

/** Whether `value` is a syntactically valid semver version (not a range). */
export function isValidVersion(value: string): boolean {
  return semverLib.valid(value) !== null;
}

/** Whether `value` is a syntactically valid semver range. */
export function isValidRange(value: string): boolean {
  return semverLib.validRange(value) !== null;
}

/** True if `version` has a prerelease component (e.g. "2.0.0-beta.1"). */
export function isPrerelease(version: Version): boolean {
  return semverLib.prerelease(version) !== null;
}

export interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease: ReadonlyArray<string | number>;
}
 
export function parse(version: Version): ParsedVersion | null {
  const parsed = semverLib.parse(version);
  if (!parsed) return null;
  return {
    major: parsed.major,
    minor: parsed.minor,
    patch: parsed.patch,
    prerelease: parsed.prerelease,
  };
}
 
export function sortAscending(versions: readonly Version[]): Version[] {
  return [...versions].sort(compare);
}
