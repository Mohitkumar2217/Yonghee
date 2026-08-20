import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MyPmError, PackageNotFoundError, IntegrityError, isMyPmError } from './index.js';

test('PackageNotFoundError has a stable code and correct instanceof chain', () => {
  const err = new PackageNotFoundError('left-pad', '99.0.0');

  assert.equal(err.code, 'PACKAGE_NOT_FOUND');
  assert.ok(err instanceof PackageNotFoundError);
  assert.ok(err instanceof MyPmError);
  assert.ok(err instanceof Error);
  assert.equal(err.context?.['packageName'], 'left-pad');
  assert.equal(err.context?.['version'], '99.0.0');
  assert.match(err.message, /left-pad@99\.0\.0/);
});

test('PackageNotFoundError without a version omits it from the message', () => {
  const err = new PackageNotFoundError('left-pad');
  assert.doesNotMatch(err.message, /@undefined/);
  assert.match(err.message, /"left-pad"/);
});

test('IntegrityError carries expected vs actual hashes in context', () => {
  const err = new IntegrityError('express@5.1.0.tgz', 'sha512-AAA', 'sha512-BBB');
  assert.equal(err.code, 'INTEGRITY_MISMATCH');
  assert.equal(err.context?.['expected'], 'sha512-AAA');
  assert.equal(err.context?.['actual'], 'sha512-BBB');
});

test('isMyPmError narrows correctly and rejects plain errors', () => {
  const domainError = new PackageNotFoundError('foo');
  const plainError = new Error('boom');

  assert.equal(isMyPmError(domainError), true);
  assert.equal(isMyPmError(plainError), false);
  assert.equal(isMyPmError('not even an error'), false);
});

test('each MyPmError subclass has a unique code', () => {
  const codes = new Set<string>();
  const instances = [new PackageNotFoundError('a'), new IntegrityError('a', 'x', 'y')];
  for (const instance of instances) {
    assert.equal(codes.has(instance.code), false, `duplicate code: ${instance.code}`);
    codes.add(instance.code);
  }
});
