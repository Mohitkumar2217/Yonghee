import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DependencyGraph } from './DependencyGraph.js';
import { nodeKey } from './types.js';
import { makeNode } from './testHelpers.js';

test('addNode stores a new node and it is retrievable by its key', () => {
  const graph = new DependencyGraph();
  const node = makeNode('express', '5.1.0');

  graph.addNode(node);

  const key = nodeKey('express', '5.1.0');
  assert.equal(graph.hasNode(key), true);
  assert.deepEqual(graph.getNode(key), node);
  assert.equal(graph.nodeCount, 1);
});

test('getNode returns undefined for a key that was never added', () => {
  const graph = new DependencyGraph();
  assert.equal(graph.getNode(nodeKey('nope', '1.0.0')), undefined);
});

test('addNode is idempotent: adding the same name@version twice returns the original instance', () => {
  const graph = new DependencyGraph();
  const first = makeNode('lodash', '4.17.21');
  const second = makeNode('lodash', '4.17.21', { integrity: 'sha512-DIFFERENT' });

  const storedFirst = graph.addNode(first);
  const storedSecond = graph.addNode(second);

  assert.equal(graph.nodeCount, 1);
  // The dedup contract: the SECOND add is a no-op, returning the
  // already-stored node — this is what lets the resolver "reuse" an
  // existing resolution (ARCHITECTURE.md §5.3) without accidentally
  // overwriting it with a different candidate.
  assert.equal(storedFirst, first);
  assert.equal(storedSecond, first);
  assert.equal(graph.getNode(nodeKey('lodash', '4.17.21'))?.integrity, first.integrity);
});

test('two different versions of the same package are distinct nodes', () => {
  const graph = new DependencyGraph();
  graph.addNode(makeNode('c', '1.5.0'));
  graph.addNode(makeNode('c', '2.0.0'));

  assert.equal(graph.nodeCount, 2);
  assert.notEqual(graph.getNode(nodeKey('c', '1.5.0')), graph.getNode(nodeKey('c', '2.0.0')));
});

test('addEdge records an outgoing edge from root to a node', () => {
  const graph = new DependencyGraph();
  const a = graph.addNode(makeNode('a', '1.0.0'));

  graph.addEdge({
    parent: 'root',
    child: nodeKey(a.name, a.version),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });

  const outgoing = graph.getOutgoingEdges('root');
  assert.equal(outgoing.length, 1);
  assert.equal(outgoing[0]?.child, nodeKey('a', '1.0.0'));
  assert.equal(graph.edgeCount, 1);
});

test('getIncomingEdges finds every parent that requested a given node', () => {
  const graph = new DependencyGraph();
  graph.addNode(makeNode('shared', '1.0.0'));

  graph.addEdge({
    parent: 'root',
    child: nodeKey('shared', '1.0.0'),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });
  graph.addEdge({
    parent: nodeKey('other-pkg', '1.0.0'),
    child: nodeKey('shared', '1.0.0'),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });

  const incoming = graph.getIncomingEdges(nodeKey('shared', '1.0.0'));
  assert.equal(incoming.length, 2);
  const parents = incoming.map((e) => e.parent).sort();
  assert.deepEqual(parents, ['other-pkg@1.0.0', 'root']);
});

test('addEdge deduplicates an exact-duplicate edge (same parent, child, range, type)', () => {
  const graph = new DependencyGraph();
  graph.addNode(makeNode('a', '1.0.0'));

  const edge = {
    parent: 'root',
    child: nodeKey('a', '1.0.0'),
    requestedRange: '^1.0.0',
    dependencyType: 'prod' as const,
  };

  graph.addEdge(edge);
  graph.addEdge({ ...edge }); // identical in every field, added again

  assert.equal(graph.edgeCount, 1);
  assert.equal(graph.getOutgoingEdges('root').length, 1);
});

test('addEdge does NOT deduplicate edges that differ only by dependencyType', () => {
  // A package could conceivably be requested as both a peer and a prod
  // dependency by different parts of the graph-building process; these
  // are meaningfully different edges and both should be kept.
  const graph = new DependencyGraph();
  graph.addNode(makeNode('react', '18.0.0'));

  graph.addEdge({
    parent: nodeKey('lib-a', '1.0.0'),
    child: nodeKey('react', '18.0.0'),
    requestedRange: '^18.0.0',
    dependencyType: 'peer',
  });
  graph.addEdge({
    parent: nodeKey('lib-a', '1.0.0'),
    child: nodeKey('react', '18.0.0'),
    requestedRange: '^18.0.0',
    dependencyType: 'prod',
  });

  assert.equal(graph.edgeCount, 2);
});

test('multiple parents can point at the same child node (deduplication scenario)', () => {
  const graph = new DependencyGraph();
  graph.addNode(makeNode('c', '2.0.0'));

  graph.addEdge({
    parent: 'root',
    child: nodeKey('c', '2.0.0'),
    requestedRange: '^2.0.0',
    dependencyType: 'prod',
  });
  graph.addEdge({
    parent: nodeKey('a', '1.0.0'),
    child: nodeKey('c', '2.0.0'),
    requestedRange: '^2.0.0',
    dependencyType: 'prod',
  });
  graph.addEdge({
    parent: nodeKey('b', '1.0.0'),
    child: nodeKey('c', '2.0.0'),
    requestedRange: '^2.0.0',
    dependencyType: 'prod',
  });

  assert.equal(graph.getIncomingEdges(nodeKey('c', '2.0.0')).length, 3);
  // Still only ONE node for c@2.0.0 — this is the whole point of
  // deduplication: many requesters, one resolved instance.
  assert.equal(graph.nodeCount, 1);
});

test('the graph can represent a circular dependency without error', () => {
  // A depends on B, B depends on A — legal in the real npm ecosystem
  // (ARCHITECTURE.md §5.5). The graph itself doesn't need any special
  // cycle-detection logic; it's just two nodes and two edges. Cycle
  // *safety* (not infinitely re-expanding a node's dependencies) is the
  // resolver's responsibility during graph *construction*, not a
  // property the storage structure has to enforce.
  const graph = new DependencyGraph();
  graph.addNode(makeNode('a', '1.0.0'));
  graph.addNode(makeNode('b', '1.0.0'));

  graph.addEdge({
    parent: nodeKey('a', '1.0.0'),
    child: nodeKey('b', '1.0.0'),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });
  graph.addEdge({
    parent: nodeKey('b', '1.0.0'),
    child: nodeKey('a', '1.0.0'),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });

  assert.equal(graph.nodeCount, 2);
  assert.equal(graph.edgeCount, 2);
  assert.equal(graph.getOutgoingEdges(nodeKey('a', '1.0.0'))[0]?.child, nodeKey('b', '1.0.0'));
  assert.equal(graph.getOutgoingEdges(nodeKey('b', '1.0.0'))[0]?.child, nodeKey('a', '1.0.0'));
});

test('getOutgoingEdges and getIncomingEdges return an empty array (not undefined) for an unknown key', () => {
  const graph = new DependencyGraph();
  assert.deepEqual(graph.getOutgoingEdges('nonexistent'), []);
  assert.deepEqual(graph.getIncomingEdges('nonexistent'), []);
});

test('getAllNodes and getAllEdges reflect everything added, in a stable-enough way to count on', () => {
  const graph = new DependencyGraph();
  graph.addNode(makeNode('a', '1.0.0'));
  graph.addNode(makeNode('b', '1.0.0'));
  graph.addEdge({
    parent: 'root',
    child: nodeKey('a', '1.0.0'),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });
  graph.addEdge({
    parent: 'root',
    child: nodeKey('b', '1.0.0'),
    requestedRange: '^1.0.0',
    dependencyType: 'dev',
  });

  assert.equal(graph.getAllNodes().length, 2);
  assert.equal(graph.getAllEdges().length, 2);
});

test('nodeKey formats as "name@version"', () => {
  assert.equal(nodeKey('express', '5.1.0'), 'express@5.1.0');
  assert.equal(nodeKey('@types/node', '20.0.0'), '@types/node@20.0.0');
});
