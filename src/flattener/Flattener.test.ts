import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DependencyGraph, nodeKey } from '../graph/index.js';
import { makeNode } from '../graph/testHelpers.js';
import { FakeLogger } from '../logging/index.js';
import { makeManifest } from '../manifest/testHelpers.js';
import { FakeRegistry } from '../registry/FakeRegistry.js';
import { buildCircularFixtures, buildConflictScenarioFixtures } from '../registry/fixtures.js';
import { Resolver } from '../resolver/index.js';
import { Flattener } from './Flattener.js';
import type { LayoutPlan } from './types.js';

/** Finds the single layout entry for a given key, asserting it's unique. */
function entryFor(plan: LayoutPlan, key: string) {
  const matches = plan.entries.filter((e) => e.nodeKey === key);
  assert.equal(
    matches.length,
    1,
    `expected exactly one layout entry for ${key}, found ${matches.length}`,
  );
  return matches[0];
}

test('golden scenario: C@2.x hoists (its requester A is a direct root dep), C@1.x nests under B', async () => {
  const registry = new FakeRegistry(buildConflictScenarioFixtures());
  const resolver = new Resolver(registry, new FakeLogger());
  const graph = await resolver.resolve(makeManifest({ dependencies: { a: '^1.0.0' } }));

  const plan = new Flattener().flatten(graph);

  const aEntry = entryFor(plan, nodeKey('a', '1.0.0'));
  const bEntry = entryFor(plan, nodeKey('b', '2.0.0'));
  const cHighEntry = entryFor(plan, nodeKey('c', '2.3.0'));
  const cLowEntry = entryFor(plan, nodeKey('c', '1.5.0'));

  assert.equal(aEntry?.targetPath, 'node_modules/a');
  assert.equal(aEntry?.hoisted, true);

  assert.equal(bEntry?.targetPath, 'node_modules/b');
  assert.equal(bEntry?.hoisted, true);

  assert.equal(cHighEntry?.targetPath, 'node_modules/c');
  assert.equal(cHighEntry?.hoisted, true);

  assert.equal(cLowEntry?.targetPath, 'node_modules/b/node_modules/c');
  assert.equal(cLowEntry?.hoisted, false);
});

test('a simple linear chain hoists everything to top level', () => {
  const graph = new DependencyGraph();
  const a = graph.addNode(makeNode('chain-a', '1.0.0'));
  const b = graph.addNode(makeNode('chain-b', '1.0.0'));
  const c = graph.addNode(makeNode('chain-c', '1.0.0'));
  graph.addEdge({
    parent: 'root',
    child: nodeKey(a.name, a.version),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });
  graph.addEdge({
    parent: nodeKey(a.name, a.version),
    child: nodeKey(b.name, b.version),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });
  graph.addEdge({
    parent: nodeKey(b.name, b.version),
    child: nodeKey(c.name, c.version),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });

  const plan = new Flattener().flatten(graph);

  assert.equal(entryFor(plan, nodeKey('chain-a', '1.0.0'))?.targetPath, 'node_modules/chain-a');
  assert.equal(entryFor(plan, nodeKey('chain-b', '1.0.0'))?.targetPath, 'node_modules/chain-b');
  assert.equal(entryFor(plan, nodeKey('chain-c', '1.0.0'))?.targetPath, 'node_modules/chain-c');
  assert.equal(
    plan.entries.every((e) => e.hoisted),
    true,
  );
  assert.equal(plan.entries.length, 3); // exactly one entry per node, no duplication
});

test('a shared, deduplicated dependency has exactly one hoisted entry (not one per requester)', () => {
  const graph = new DependencyGraph();
  const x = graph.addNode(makeNode('lib-x', '1.0.0'));
  const y = graph.addNode(makeNode('lib-y', '1.0.0'));
  const shared = graph.addNode(makeNode('shared', '1.2.0'));
  graph.addEdge({
    parent: 'root',
    child: nodeKey(x.name, x.version),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });
  graph.addEdge({
    parent: 'root',
    child: nodeKey(y.name, y.version),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });
  graph.addEdge({
    parent: nodeKey(x.name, x.version),
    child: nodeKey(shared.name, shared.version),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });
  graph.addEdge({
    parent: nodeKey(y.name, y.version),
    child: nodeKey(shared.name, shared.version),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });

  const plan = new Flattener().flatten(graph);

  const sharedEntries = plan.entries.filter((e) => e.nodeKey === nodeKey('shared', '1.2.0'));
  assert.equal(sharedEntries.length, 1);
  assert.equal(sharedEntries[0]?.targetPath, 'node_modules/shared');
  assert.equal(sharedEntries[0]?.hoisted, true);
});

test('a non-hoisted version requested by two different non-root parents gets TWO physical locations', () => {
  const graph = new DependencyGraph();
  const p1 = graph.addNode(makeNode('p1', '1.0.0'));
  const p2 = graph.addNode(makeNode('p2', '1.0.0'));
  const winner = graph.addNode(makeNode('shared-name', '2.0.0'));
  const loser = graph.addNode(makeNode('shared-name', '1.0.0'));

  graph.addEdge({
    parent: 'root',
    child: nodeKey(p1.name, p1.version),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });
  graph.addEdge({
    parent: 'root',
    child: nodeKey(p2.name, p2.version),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });
  // A direct root dependency on "winner" makes it the shallowest (depth 1) requester for "shared-name".
  graph.addEdge({
    parent: 'root',
    child: nodeKey(winner.name, winner.version),
    requestedRange: '^2.0.0',
    dependencyType: 'prod',
  });
  // p1 and p2 both need the older, incompatible version.
  graph.addEdge({
    parent: nodeKey(p1.name, p1.version),
    child: nodeKey(loser.name, loser.version),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });
  graph.addEdge({
    parent: nodeKey(p2.name, p2.version),
    child: nodeKey(loser.name, loser.version),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });

  const plan = new Flattener().flatten(graph);

  const winnerEntries = plan.entries.filter((e) => e.nodeKey === nodeKey('shared-name', '2.0.0'));
  assert.equal(winnerEntries.length, 1);
  assert.equal(winnerEntries[0]?.targetPath, 'node_modules/shared-name');
  assert.equal(winnerEntries[0]?.hoisted, true);

  const loserEntries = plan.entries.filter((e) => e.nodeKey === nodeKey('shared-name', '1.0.0'));
  assert.equal(
    loserEntries.length,
    2,
    'the non-hoisted version should be replicated under EACH of its two parents',
  );
  const paths = loserEntries.map((e) => e.targetPath).sort();
  assert.deepEqual(paths, [
    'node_modules/p1/node_modules/shared-name',
    'node_modules/p2/node_modules/shared-name',
  ]);
  assert.equal(
    loserEntries.every((e) => e.hoisted === false),
    true,
  );
});

test('nesting cascades correctly to a third level when a non-hoisted parent itself has a non-hoisted child', () => {
  // root -> mid (hoisted) -> inner-loser (nested under mid, loses to inner-winner at root depth)
  //       -> inner-loser -> deepest-loser (nested under mid/inner, loses to deepest-winner at root depth)
  // "deepest-loser" is only reachable through the already-nested
  // inner-loser, so its own nested path must cascade a level deeper —
  // this only happens because a genuine competing version
  // (deepest-winner, requested directly by root) forces deepest-loser
  // to lose its own hoisting decision. Without that real conflict,
  // correct npm-style hoisting would legitimately lift deepest-loser
  // straight to the top level instead (nothing else claims that name),
  // which would make a "must nest" expectation wrong, not the algorithm.
  const graph = new DependencyGraph();
  const mid = graph.addNode(makeNode('mid', '1.0.0'));
  const innerWinner = graph.addNode(makeNode('inner', '2.0.0'));
  const innerLoser = graph.addNode(makeNode('inner', '1.0.0'));
  const deepestWinner = graph.addNode(makeNode('deepest', '2.0.0'));
  const deepestLoser = graph.addNode(makeNode('deepest', '1.0.0'));

  graph.addEdge({
    parent: 'root',
    child: nodeKey(mid.name, mid.version),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });
  graph.addEdge({
    parent: 'root',
    child: nodeKey(innerWinner.name, innerWinner.version),
    requestedRange: '^2.0.0',
    dependencyType: 'prod',
  });
  graph.addEdge({
    parent: 'root',
    child: nodeKey(deepestWinner.name, deepestWinner.version),
    requestedRange: '^2.0.0',
    dependencyType: 'prod',
  });
  graph.addEdge({
    parent: nodeKey(mid.name, mid.version),
    child: nodeKey(innerLoser.name, innerLoser.version),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });
  graph.addEdge({
    parent: nodeKey(innerLoser.name, innerLoser.version),
    child: nodeKey(deepestLoser.name, deepestLoser.version),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });

  const plan = new Flattener().flatten(graph);

  assert.equal(entryFor(plan, nodeKey('mid', '1.0.0'))?.targetPath, 'node_modules/mid');
  assert.equal(entryFor(plan, nodeKey('inner', '2.0.0'))?.targetPath, 'node_modules/inner');
  assert.equal(entryFor(plan, nodeKey('deepest', '2.0.0'))?.targetPath, 'node_modules/deepest');
  assert.equal(
    entryFor(plan, nodeKey('inner', '1.0.0'))?.targetPath,
    'node_modules/mid/node_modules/inner',
  );
  assert.equal(
    entryFor(plan, nodeKey('deepest', '1.0.0'))?.targetPath,
    'node_modules/mid/node_modules/inner/node_modules/deepest',
  );
});

test('a circular dependency graph flattens without hanging (both nodes trivially hoist, single version each)', async () => {
  const registry = new FakeRegistry(buildCircularFixtures());
  const resolver = new Resolver(registry, new FakeLogger());
  const graph = await resolver.resolve(makeManifest({ dependencies: { 'cycle-x': '^1.0.0' } }));

  const plan = new Flattener().flatten(graph);

  assert.equal(entryFor(plan, nodeKey('cycle-x', '1.0.0'))?.targetPath, 'node_modules/cycle-x');
  assert.equal(entryFor(plan, nodeKey('cycle-y', '1.0.0'))?.targetPath, 'node_modules/cycle-y');
  assert.equal(plan.entries.length, 2);
});

test('an empty graph flattens to an empty plan', () => {
  const graph = new DependencyGraph();
  const plan = new Flattener().flatten(graph);
  assert.deepEqual(plan.entries, []);
});

test('hoisting tie-break: when requester depths are equal, the version with more distinct requesters wins', () => {
  const graph = new DependencyGraph();
  const p1 = graph.addNode(makeNode('p1', '1.0.0'));
  const p2 = graph.addNode(makeNode('p2', '1.0.0'));
  const p3 = graph.addNode(makeNode('p3', '1.0.0'));
  const popular = graph.addNode(makeNode('contested', '1.0.0'));
  const lonely = graph.addNode(makeNode('contested', '2.0.0'));

  for (const p of [p1, p2, p3]) {
    graph.addEdge({
      parent: 'root',
      child: nodeKey(p.name, p.version),
      requestedRange: '^1.0.0',
      dependencyType: 'prod',
    });
  }
  // "popular" (1.0.0) is requested by p1 AND p2 (both depth 1); "lonely" (2.0.0) only by p3 (also depth 1).
  graph.addEdge({
    parent: nodeKey(p1.name, p1.version),
    child: nodeKey(popular.name, popular.version),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });
  graph.addEdge({
    parent: nodeKey(p2.name, p2.version),
    child: nodeKey(popular.name, popular.version),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });
  graph.addEdge({
    parent: nodeKey(p3.name, p3.version),
    child: nodeKey(lonely.name, lonely.version),
    requestedRange: '^2.0.0',
    dependencyType: 'prod',
  });

  const plan = new Flattener().flatten(graph);

  const popularEntry = entryFor(plan, nodeKey('contested', '1.0.0'));
  const lonelyEntry = entryFor(plan, nodeKey('contested', '2.0.0'));

  assert.equal(popularEntry?.hoisted, true);
  assert.equal(popularEntry?.targetPath, 'node_modules/contested');
  assert.equal(lonelyEntry?.hoisted, false);
});
