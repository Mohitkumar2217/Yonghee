import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  satisfies,
  maxSatisfying,
  compare,
  isValidVersion,
  isValidRange,
  isPrerelease,
  parse,
  sortAscending,
} from './semver.js';

test('satisfies: caret range allows minor/patch bumps but not major', () => {
  assert.equal(satisfies('1.2.3', '^1.2.3'), true);
  assert.equal(satisfies('1.9.9', '^1.2.3'), true);
  assert.equal(satisfies('2.0.0', '^1.2.3'), false);
  assert.equal(satisfies('1.2.2', '^1.2.3'), false);
});

test('satisfies: tilde range allows patch bumps but not minor', () => {
  assert.equal(satisfies('1.2.3', '~1.2.3'), true);
  assert.equal(satisfies('1.2.9', '~1.2.3'), true);
  assert.equal(satisfies('1.3.0', '~1.2.3'), false);
});

test('satisfies: caret range special-cases 0.x versions (0.x.y is treated stricter)', () => {
  // ^0.2.3 only allows patch bumps, per semver spec — this is the
  // fiddly edge case called out in ARCHITECTURE.md §15 as a reason to
  // trust a battle-tested library rather than hand-rolling this.
  assert.equal(satisfies('0.2.3', '^0.2.3'), true);
  assert.equal(satisfies('0.2.9', '^0.2.3'), true);
  assert.equal(satisfies('0.3.0', '^0.2.3'), false);
});

test('satisfies: >= / <= comparison ranges', () => {
  assert.equal(satisfies('1.5.0', '>=1.0.0'), true);
  assert.equal(satisfies('0.9.0', '>=1.0.0'), false);
  assert.equal(satisfies('1.0.0', '<=1.0.0'), true);
  assert.equal(satisfies('1.0.1', '<=1.0.0'), false);
});

test('satisfies: x-ranges and wildcard', () => {
  assert.equal(satisfies('1.5.3', '1.x'), true);
  assert.equal(satisfies('2.0.0', '1.x'), false);
  assert.equal(satisfies('1.2.9', '1.2.x'), true);
  assert.equal(satisfies('1.3.0', '1.2.x'), false);
  assert.equal(satisfies('99.99.99', '*'), true);
});

test('satisfies: a prerelease version does NOT satisfy a non-prerelease range by default', () => {
  // This matches npm's default behavior and is exactly the kind of
  // subtle rule ARCHITECTURE.md §15 flags as a reason to use the
  // `semver` library instead of a hand-rolled implementation.
  assert.equal(satisfies('1.3.0-beta.1', '^1.2.3'), false);
});

test('satisfies: a prerelease range only matches the same [major,minor,patch] prerelease line', () => {
  assert.equal(satisfies('1.3.0-beta.2', '^1.3.0-beta.1'), true);
  assert.equal(satisfies('2.0.0-beta.1', '^1.3.0-beta.1'), false);
});

test('maxSatisfying: picks the highest non-prerelease version satisfying the range', () => {
  const versions = ['1.0.0', '1.2.0', '1.2.3', '1.9.9', '2.0.0', '1.3.0-beta.1'];
  assert.equal(maxSatisfying(versions, '^1.2.3'), '1.9.9');
});

test('maxSatisfying: returns null when nothing satisfies the range', () => {
  assert.equal(maxSatisfying(['1.0.0', '1.1.0'], '^2.0.0'), null);
});

test('maxSatisfying: does not mutate the input array', () => {
  const versions = ['2.0.0', '1.0.0', '1.5.0'];
  const copy = [...versions];
  maxSatisfying(versions, '^1.0.0');
  assert.deepEqual(versions, copy);
});

test('compare: orders versions by precedence, not string comparison', () => {
  // String comparison would put "1.9.0" after "1.10.0" incorrectly;
  // semver comparison gets this right.
  assert.ok(compare('1.9.0', '1.10.0') < 0);
  assert.ok(compare('1.10.0', '1.9.0') > 0);
  assert.equal(compare('1.2.3', '1.2.3'), 0);
});

test('sortAscending: sorts a list of versions by semver precedence', () => {
  const sorted = sortAscending(['1.10.0', '1.2.0', '1.9.0', '2.0.0']);
  assert.deepEqual(sorted, ['1.2.0', '1.9.0', '1.10.0', '2.0.0']);
});

test('isValidVersion: distinguishes real versions from ranges/garbage', () => {
  assert.equal(isValidVersion('1.2.3'), true);
  assert.equal(isValidVersion('^1.2.3'), false);
  assert.equal(isValidVersion('not-a-version'), false);
});

test('isValidRange: accepts ranges but not garbage', () => {
  assert.equal(isValidRange('^1.2.3'), true);
  assert.equal(isValidRange('~1.2.3'), true);
  assert.equal(isValidRange('>=1.0.0 <2.0.0'), true);
  assert.equal(isValidRange('*'), true);
  assert.equal(isValidRange('totally not a range'), false);
});

test('isPrerelease: detects prerelease versions', () => {
  assert.equal(isPrerelease('1.0.0'), false);
  assert.equal(isPrerelease('1.0.0-beta.1'), true);
});

test('parse: extracts components of a valid version', () => {
  const parsed = parse('1.2.3-beta.4');
  assert.equal(parsed?.major, 1);
  assert.equal(parsed?.minor, 2);
  assert.equal(parsed?.patch, 3);
  assert.deepEqual(parsed?.prerelease, ['beta', 4]);
});

test('parse: returns null for an invalid version string', () => {
  assert.equal(parse('not-a-version'), null);
});
