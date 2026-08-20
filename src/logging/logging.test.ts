import assert from 'node:assert/strict';
import { test } from 'node:test';

import { FakeLogger } from './FakeLogger.js';
import { ConsoleLogger } from './ConsoleLogger.js';

test('FakeLogger records entries with the right level and message', () => {
  const logger = new FakeLogger();
  logger.info('starting install', { packageName: 'express' });

  assert.equal(logger.entries.length, 1);
  assert.equal(logger.entries[0]?.level, 'info');
  assert.equal(logger.entries[0]?.message, 'starting install');
  assert.equal(logger.entries[0]?.meta?.['packageName'], 'express');
});

test('FakeLogger.hasEntry finds a matching log by substring', () => {
  const logger = new FakeLogger();
  logger.warn('cache entry corrupted, re-downloading');

  assert.equal(logger.hasEntry('warn', 'corrupted'), true);
  assert.equal(logger.hasEntry('warn', 'nonexistent'), false);
  assert.equal(logger.hasEntry('error', 'corrupted'), false);
});

test('child logger merges base meta into every subsequent call', () => {
  const logger = new FakeLogger();
  const child = logger.child({ packageName: 'lodash' });
  child.info('resolved version', { version: '4.17.21' });

  assert.equal(logger.entries.length, 1);
  assert.equal(logger.entries[0]?.meta?.['packageName'], 'lodash');
  assert.equal(logger.entries[0]?.meta?.['version'], '4.17.21');
});

test('ConsoleLogger respects the configured minimum level', () => {
  const calls: Array<{ fn: string; args: unknown[] }> = [];
  const sink = {
    debug: (...args: unknown[]) => calls.push({ fn: 'debug', args }),
    info: (...args: unknown[]) => calls.push({ fn: 'info', args }),
    warn: (...args: unknown[]) => calls.push({ fn: 'warn', args }),
    error: (...args: unknown[]) => calls.push({ fn: 'error', args }),
  };

  const logger = new ConsoleLogger({ level: 'warn', sink });
  logger.debug('should be suppressed');
  logger.info('should also be suppressed');
  logger.warn('should appear');
  logger.error('should also appear');

  assert.equal(calls.length, 2);
  assert.equal(calls[0]?.fn, 'warn');
  assert.equal(calls[1]?.fn, 'error');
});

test('ConsoleLogger at debug level emits everything', () => {
  const calls: string[] = [];
  const sink = {
    debug: () => calls.push('debug'),
    info: () => calls.push('info'),
    warn: () => calls.push('warn'),
    error: () => calls.push('error'),
  };

  const logger = new ConsoleLogger({ level: 'debug', sink });
  logger.debug('d');
  logger.info('i');
  logger.warn('w');
  logger.error('e');

  assert.deepEqual(calls, ['debug', 'info', 'warn', 'error']);
});
