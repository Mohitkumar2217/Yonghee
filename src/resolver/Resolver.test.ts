import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PackageNotFoundError, VersionResolutionError } from '../errors/index.js';
import { nodeKey } from '../graph/index.js';
import { FakeLogger } from '../logging/index.js';
import { makeManifest } from '../manifest/testHelpers.js';
import { FakeRegistry } from '../registry/FakeRegistry.js';
import {
  buildCircularFixtures,
  buildConflictScenarioFixtures,
  buildLinearChainFixtures,
  buildPackageMetadata,
  buildPeerDependencyFixtures,
} from '../registry/fixtures.js';
import { Resolver } from './Resolver.js';

test('golden scenario: A depends on B^2.0.0 + C^2.0.0, B depends on C^1.0.0', async () => {
  // This is the exact conflict scenario from ARCHITECTURE.md §5.4 / §5.6.
  // C's incompatible ranges (^1.0.0 from B vs ^2.0.0 from A) cannot hoist
  // to a single shared version, so the resolver must produce TWO
  // distinct c nodes.
  const registry = new FakeRegistry(buildConflictScenarioFixtures());
  const logger = new FakeLogger();
  const resolver = new Resolver(registry, logger);

  const manifest = makeManifest({ dependencies: { a: '^1.0.0' } });
  const graph = await resolver.resolve(manifest);

  // a@1.0.0, b@2.0.0, c@2.3.0 (satisfies ^2.0.0, highest of 1.0.0/1.5.0/2.0.0/2.3.0),
  // c@1.5.0 (satisfies ^1.0.0, highest of 1.0.0/1.5.0) => 4 nodes total.
  assert.equal(graph.nodeCount, 4);

  const aKey = nodeKey('a', '1.0.0');
  const bKey = nodeKey('b', '2.0.0');
  const cHighKey = nodeKey('c', '2.3.0');
  const cLowKey = nodeKey('c', '1.5.0');

  assert.ok(graph.hasNode(aKey), 'a@1.0.0 should be resolved');
  assert.ok(graph.hasNode(bKey), 'b@2.0.0 should be resolved');
  assert.ok(graph.hasNode(cHighKey), "c@2.3.0 (satisfying A's ^2.0.0) should be resolved");
  assert.ok(graph.hasNode(cLowKey), "c@1.5.0 (satisfying B's ^1.0.0) should be resolved");

  // root -> a@1.0.0
  const rootEdges = graph.getOutgoingEdges('root');
  assert.equal(rootEdges.length, 1);
  assert.equal(rootEdges[0]?.child, aKey);

  // a@1.0.0 -> b@2.0.0 and a@1.0.0 -> c@2.3.0
  const aEdges = graph.getOutgoingEdges(aKey);
  assert.equal(aEdges.length, 2);
  assert.ok(aEdges.some((e) => e.child === bKey && e.requestedRange === '^2.0.0'));
  assert.ok(aEdges.some((e) => e.child === cHighKey && e.requestedRange === '^2.0.0'));

  // b@2.0.0 -> c@1.5.0 (the nested, non-hoisted resolution)
  const bEdges = graph.getOutgoingEdges(bKey);
  assert.equal(bEdges.length, 1);
  assert.equal(bEdges[0]?.child, cLowKey);
  assert.equal(bEdges[0]?.requestedRange, '^1.0.0');
});

test('golden scenario: registry metadata for the conflicted package is fetched only once (memoization)', async () => {
  const registry = new FakeRegistry(buildConflictScenarioFixtures());
  const resolver = new Resolver(registry, new FakeLogger());

  await resolver.resolve(makeManifest({ dependencies: { a: '^1.0.0' } }));

  // Even though 'c' is requested by both a@1.0.0 and b@2.0.0 (with
  // different ranges, producing two nodes), the underlying registry
  // call for 'c's metadata should only happen once per resolve() —
  // ARCHITECTURE.md §5.6.
  assert.equal(registry.requestCountFor('c'), 1);
  assert.equal(registry.requestCountFor('a'), 1);
  assert.equal(registry.requestCountFor('b'), 1);
});

test('a simple linear chain resolves with no conflicts', async () => {
  const registry = new FakeRegistry(buildLinearChainFixtures());
  const resolver = new Resolver(registry, new FakeLogger());

  const graph = await resolver.resolve(makeManifest({ dependencies: { 'chain-a': '^1.0.0' } }));

  assert.equal(graph.nodeCount, 3);
  assert.ok(graph.hasNode(nodeKey('chain-a', '1.0.0')));
  assert.ok(graph.hasNode(nodeKey('chain-b', '1.0.0')));
  assert.ok(graph.hasNode(nodeKey('chain-c', '1.0.0')));
});

test('a shared dependency requested compatibly by two packages is deduplicated to one node', async () => {
  const fixtures = {
    'lib-x': buildPackageMetadata('lib-x', { '1.0.0': { dependencies: { shared: '^1.0.0' } } }),
    'lib-y': buildPackageMetadata('lib-y', { '1.0.0': { dependencies: { shared: '^1.0.0' } } }),
    shared: buildPackageMetadata('shared', { '1.0.0': {}, '1.2.0': {} }),
  };
  const registry = new FakeRegistry(fixtures);
  const resolver = new Resolver(registry, new FakeLogger());

  const graph = await resolver.resolve(
    makeManifest({ dependencies: { 'lib-x': '^1.0.0', 'lib-y': '^1.0.0' } }),
  );

  // lib-x, lib-y, and exactly ONE shared node (1.2.0, the highest
  // satisfying ^1.0.0) — both requesters point at the same instance.
  assert.equal(graph.nodeCount, 3);
  const sharedKey = nodeKey('shared', '1.2.0');
  assert.ok(graph.hasNode(sharedKey));
  assert.equal(graph.getIncomingEdges(sharedKey).length, 2);
});

test('circular dependency resolves without hanging and produces the expected small graph', async () => {
  const registry = new FakeRegistry(buildCircularFixtures());
  const resolver = new Resolver(registry, new FakeLogger());

  const graph = await resolver.resolve(makeManifest({ dependencies: { 'cycle-x': '^1.0.0' } }));

  assert.equal(graph.nodeCount, 2);
  // root->x, x->y, y->x = 3 edges total.
  assert.equal(graph.edgeCount, 3);
  assert.equal(
    graph.getOutgoingEdges(nodeKey('cycle-x', '1.0.0'))[0]?.child,
    nodeKey('cycle-y', '1.0.0'),
  );
  assert.equal(
    graph.getOutgoingEdges(nodeKey('cycle-y', '1.0.0'))[0]?.child,
    nodeKey('cycle-x', '1.0.0'),
  );
});

test('devOnly: a package reachable only through root devDependencies is flagged devOnly', async () => {
  const fixtures = {
    'test-runner': buildPackageMetadata('test-runner', { '1.0.0': {} }),
  };
  const registry = new FakeRegistry(fixtures);
  const resolver = new Resolver(registry, new FakeLogger());

  const graph = await resolver.resolve(
    makeManifest({ devDependencies: { 'test-runner': '^1.0.0' } }),
  );

  const node = graph.getNode(nodeKey('test-runner', '1.0.0'));
  assert.equal(node?.devOnly, true);
});

test('devOnly: a package reachable through a regular dependency is NOT devOnly', async () => {
  const registry = new FakeRegistry(buildLinearChainFixtures());
  const resolver = new Resolver(registry, new FakeLogger());

  const graph = await resolver.resolve(makeManifest({ dependencies: { 'chain-a': '^1.0.0' } }));

  assert.equal(graph.getNode(nodeKey('chain-a', '1.0.0'))?.devOnly, false);
  assert.equal(graph.getNode(nodeKey('chain-c', '1.0.0'))?.devOnly, false);
});

test('devOnly: a package reachable via BOTH a dev and a prod path is NOT devOnly', async () => {
  const fixtures = {
    shared: buildPackageMetadata('shared', { '1.0.0': {} }),
  };
  const registry = new FakeRegistry(fixtures);
  const resolver = new Resolver(registry, new FakeLogger());

  const graph = await resolver.resolve(
    makeManifest({ dependencies: { shared: '^1.0.0' }, devDependencies: { shared: '^1.0.0' } }),
  );

  assert.equal(graph.nodeCount, 1);
  assert.equal(graph.getNode(nodeKey('shared', '1.0.0'))?.devOnly, false);
});

test('optionalDependencies: an unsatisfiable optional dependency is skipped with a warning, not a fatal error', async () => {
  const fixtures = {
    'has-optional': buildPackageMetadata('has-optional', {
      '1.0.0': { optionalDependencies: { 'does-not-exist': '^1.0.0' } },
    }),
  };
  const registry = new FakeRegistry(fixtures);
  const logger = new FakeLogger();
  const resolver = new Resolver(registry, logger);

  const graph = await resolver.resolve(
    makeManifest({ dependencies: { 'has-optional': '^1.0.0' } }),
  );

  assert.equal(graph.nodeCount, 1); // only has-optional itself, the missing optional dep is skipped
  assert.equal(logger.hasEntry('warn', 'optional dependency "does-not-exist" not found'), true);
});

test('optionalDependencies: a satisfiable optional dependency IS resolved and installed', async () => {
  const fixtures = {
    'has-optional': buildPackageMetadata('has-optional', {
      '1.0.0': { optionalDependencies: { fsevents: '^2.0.0' } },
    }),
    fsevents: buildPackageMetadata('fsevents', { '2.3.0': {} }),
  };
  const registry = new FakeRegistry(fixtures);
  const resolver = new Resolver(registry, new FakeLogger());

  const graph = await resolver.resolve(
    makeManifest({ dependencies: { 'has-optional': '^1.0.0' } }),
  );

  assert.equal(graph.nodeCount, 2);
  assert.ok(graph.hasNode(nodeKey('fsevents', '2.3.0')));
});

test('peerDependencies: resolved fresh when nothing else in the graph claims that package yet', async () => {
  const registry = new FakeRegistry(buildPeerDependencyFixtures());
  const resolver = new Resolver(registry, new FakeLogger());

  const graph = await resolver.resolve(makeManifest({ dependencies: { 'ui-library': '^1.0.0' } }));

  assert.equal(graph.nodeCount, 2);
  // react's only version satisfying ^18.0.0 among [17.0.0, 18.2.0] is 18.2.0.
  assert.ok(graph.hasNode(nodeKey('react', '18.2.0')));
});

test('peerDependencies: reuses an existing incompatible version with a warning instead of duplicating', async () => {
  const registry = new FakeRegistry(buildPeerDependencyFixtures());
  const logger = new FakeLogger();
  const resolver = new Resolver(registry, logger);

  // root directly depends on react@^17.0.0 AND ui-library, whose peer
  // dependency wants react@^18.0.0 — an unsatisfiable conflict that
  // must NOT produce a second react node.
  const graph = await resolver.resolve(
    makeManifest({ dependencies: { react: '^17.0.0', 'ui-library': '^1.0.0' } }),
  );

  const reactNodes = graph.getAllNodes().filter((n) => n.name === 'react');
  assert.equal(reactNodes.length, 1, 'peer conflict must not create a duplicate react node');
  assert.equal(reactNodes[0]?.version, '17.0.0');
  assert.equal(logger.hasEntry('warn', 'peer dependency conflict'), true);
});

test('peerDependencies: reuses an existing COMPATIBLE version silently (no warning)', async () => {
  const registry = new FakeRegistry(buildPeerDependencyFixtures());
  const logger = new FakeLogger();
  const resolver = new Resolver(registry, logger);

  const graph = await resolver.resolve(
    makeManifest({ dependencies: { react: '^18.0.0', 'ui-library': '^1.0.0' } }),
  );

  const reactNodes = graph.getAllNodes().filter((n) => n.name === 'react');
  assert.equal(reactNodes.length, 1);
  assert.equal(reactNodes[0]?.version, '18.2.0');
  assert.equal(logger.hasEntry('warn', 'peer dependency conflict'), false);
});

test('a missing prod dependency package throws PackageNotFoundError', async () => {
  const registry = new FakeRegistry({});
  const resolver = new Resolver(registry, new FakeLogger());

  await assert.rejects(
    () => resolver.resolve(makeManifest({ dependencies: { ghost: '^1.0.0' } })),
    PackageNotFoundError,
  );
});

test('a prod dependency with an unsatisfiable range throws VersionResolutionError', async () => {
  const registry = new FakeRegistry(buildLinearChainFixtures());
  const resolver = new Resolver(registry, new FakeLogger());

  await assert.rejects(
    () => resolver.resolve(makeManifest({ dependencies: { 'chain-a': '^99.0.0' } })),
    VersionResolutionError,
  );
});

test('a missing DEV dependency package also throws (dev deps are not best-effort)', async () => {
  const registry = new FakeRegistry({});
  const resolver = new Resolver(registry, new FakeLogger());

  await assert.rejects(
    () => resolver.resolve(makeManifest({ devDependencies: { ghost: '^1.0.0' } })),
    PackageNotFoundError,
  );
});

test('an empty manifest resolves to an empty graph without error', async () => {
  const registry = new FakeRegistry({});
  const resolver = new Resolver(registry, new FakeLogger());

  const graph = await resolver.resolve(makeManifest());

  assert.equal(graph.nodeCount, 0);
  assert.equal(graph.edgeCount, 0);
});

test('transitive devDependencies of a resolved package are never installed', async () => {
  const fixtures = {
    'has-dev-deps': buildPackageMetadata('has-dev-deps', {
      '1.0.0': { devDependencies: { 'should-not-appear': '^1.0.0' } },
    }),
  };
  const registry = new FakeRegistry(fixtures);
  const resolver = new Resolver(registry, new FakeLogger());

  const graph = await resolver.resolve(
    makeManifest({ dependencies: { 'has-dev-deps': '^1.0.0' } }),
  );

  assert.equal(graph.nodeCount, 1);
  assert.equal(registry.requestCountFor('should-not-appear'), 0);
});
