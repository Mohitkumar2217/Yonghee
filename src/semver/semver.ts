/**
 * Thin wrapper around the `semver` npm package — the same library npm
 * itself uses for range/version handling.
 *
 * ARCHITECTURE.md §15 decision: use a mature existing library rather than
 * hand-rolling semver parsing, since the range grammar (^, ~, x-ranges,
 * hyphen ranges, prerelease precedence) has a lot of standardized-but-
 * fiddly edge cases that aren't where this project's value lies.
 *
 * This module is the *only* place in the codebase that imports `semver`
 * directly. The resolver and everything above it only calls the functions
 * exported here — so if we ever need to swap the underlying library
 * (bundle size, licensing, custom range extensions), only this file changes.
 */
import * as semverLib from 'semver';

/** A single, fully-specified version, e.g. "5.1.0" or "2.0.0-beta.1". */
export type Version = string;

/** A range expression, e.g. "^5.0.0", "~1.2.3", ">=1.0.0 <2.0.0", "*". */
export type Range = string;

/**
 * Whether `version` satisfies `range`.
 *
 * By default (matching npm's own behavior), a prerelease version only
 * satisfies a range if the range itself explicitly references a
 * prerelease with the same [major, minor, patch] tuple — this is
 * `semver`'s default `includePrerelease: false` behavior, which is what
 * we want so `^1.0.0` doesn't silently pull in `1.0.1-alpha.0`.
 */
export function satisfies(version: Version, range: Range): boolean {
  return semverLib.satisfies(version, range, { includePrerelease: false });
}

/**
 * Returns the highest version in `versions` that satisfies `range`, or
 * `null` if none do. This is the core of version selection (see
 * ARCHITECTURE.md §5.3) — "highest non-prerelease version satisfying the
 * range" is exactly `maxSatisfying`'s default behavior.
 */
export function maxSatisfying(versions: readonly Version[], range: Range): Version | null {
  return semverLib.maxSatisfying([...versions], range, { includePrerelease: false });
}

/**
 * Compares two versions for sort ordering: negative if `a < b`, positive
 * if `a > b`, zero if equal in precedence.
 */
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

/** Parses a version string into its components, or null if invalid. */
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

/**
 * Sorts versions ascending (lowest precedence first), returning a new array.
 */
export function sortAscending(versions: readonly Version[]): Version[] {
  return [...versions].sort(compare);
}
