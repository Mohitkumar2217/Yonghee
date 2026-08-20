# yonghee — 15-Day Build Roadmap

Project (formerly "mypm") renamed to **yonghee**. This roadmap compresses the architecture from the design doc into a realistic 15-day build plan, with resources per topic and where to ask me for code.

Reality check up front: a *fully* production-grade, npm-compatible package manager (workspaces, pnpm-style store, full audit tooling) is a multi-month project even for experienced teams. In 15 days, the honest target is:

> **A working MVP + most of V1**: `init`, `install`, `install <pkg>`, `uninstall`, `update`, `list`, `run`, `info`, `cache`, real npm registry integration, correct resolver with conflict handling, lockfile, content-addressable cache, npm-style node_modules, basic security (integrity + path-traversal + opt-in scripts).

Full V2 (workspaces, pnpm-style linking, audit) is explicitly **out of scope for the 15 days** — noted at the end as "after day 15."

Say **"help me with day N"** or **"give me code for X"** at any point and I'll write the actual TypeScript for that piece.

---

## How the 15 days are structured

- Days 1–3: foundations + leaf modules (no ecosystem-specific logic yet — these are "plumbing" you build once and barely touch again).
- Days 4–6: the algorithmic core (semver, graph, resolver) — this is the hardest and most important part, so it gets 3 full days.
- Days 7–9: registry + network + cache — connect to the real npm registry.
- Days 10–12: installer + lockfile — turn a resolved graph into a working `node_modules`.
- Days 13–14: CLI + remaining commands — wire everything into a usable tool.
- Day 15: testing pass, polish, README, buffer for whatever slipped.

Each day below has: **goal**, **what "done" looks like**, and **resources**.

---

## Day 1 — Project scaffolding + errors + logging

**Goal:** repo compiles, has strict TypeScript, lint/format, and the two leaf modules everything else depends on (`errors/`, `logging/`).

**Done when:** `npm run build` and `npm run lint` both pass on an empty-ish project with a `MyPmError` hierarchy and a working `Logger`.

**Resources:**
- TypeScript strict mode setup: https://www.typescriptlang.org/tsconfig#strict
- Node.js ESM + TS project setup (2025-era, `"type": "module"`): https://nodejs.org/api/esm.html
- ESLint flat config: https://eslint.org/docs/latest/use/configure/configuration-files
- Custom error classes pattern in TS: https://www.typescriptlang.org/docs/handbook/2/classes.html#extends-clauses (extending `Error` correctly, incl. the `Object.setPrototypeOf` gotcha)

**Ask me for code:** `errors/` hierarchy, `logging/` interface + console implementation, `tsconfig.json`, ESLint/Prettier config.

---

## Day 2 — Filesystem abstraction + config

**Goal:** `FileSystem` interface, `NodeFileSystem` implementation, `atomicWrite`, plus `ConfigResolver` with the 5-layer precedence.

**Done when:** you can call `atomicWrite` and kill the process mid-write (simulate) without ever seeing a half-written file; `config list`-style resolution works with flag > env > project > user > default.

**Resources:**
- Node `fs/promises` API: https://nodejs.org/api/fs.html#promises-api
- Atomic file writes pattern (temp file + rename): https://engineering.linkedin.com/blog/2022/atomic-file-writes (or search "atomic file write rename same filesystem node.js")
- Env var config precedence patterns: look at how `npm` itself documents `.npmrc` precedence: https://docs.npmjs.com/cli/v10/configuring-npm/npmrc

**Ask me for code:** `filesystem/` interface + impl + in-memory fake, `config/` resolver + schema.

---

## Day 3 — Manifest parsing + semver wrapper

**Goal:** `PackageManifest` parser/validator for `package.json`, and a thin wrapper around the `semver` npm package.

**Done when:** you can parse a real `package.json`, get typed `dependencies`/`devDependencies`/etc., and call `satisfies(version, range)` / `maxSatisfying(versions, range)` through your own wrapper (not calling `semver` directly elsewhere in the codebase).

**Resources:**
- `semver` package docs (ranges, functions): https://github.com/npm/node-semver
- npm's own `package.json` field spec (what's valid): https://docs.npmjs.com/cli/v10/configuring-npm/package-json
- Semver spec itself (useful for understanding `^`/`~` precisely): https://semver.org/

**Ask me for code:** `manifest/` reader + validator + types, `semver/` wrapper module.

---

## Day 4 — Dependency graph data structure

**Goal:** `PackageNode`, `DependencyEdge`, `DependencyGraph` — pure data structure, no I/O.

**Done when:** you can manually construct a small graph (3–4 packages) in a unit test, add duplicate edges to the same node, and assert dedup works (same `name@version` key returns the same node instance).

**Resources:**
- Graph data structure fundamentals (adjacency list, the right structure here): https://www.freecodecamp.org/news/data-structures-101-graphs-a-visual-introduction-for-beginners/
- How npm's own resolution *conceptually* models this (blog explainer, not code you copy): search "npm dependency resolution algorithm explained" — e.g. https://blog.npmjs.org/post/101775448305/npms-package-json-handling and https://www.voidcanvas.com (any well-reviewed explainer on npm's hoisting algorithm helps build intuition before day 5–6).

**Ask me for code:** `graph/` module (`PackageNode`, `DependencyEdge`, `DependencyGraph` with `addNode`, `addEdge`, `getNode`, `traverse`).

---

## Day 5 — Fake registry + Registry interface

**Goal:** `Registry` interface, and a `FakeRegistry` (in-memory, seeded from fixture JSON) so the resolver can be built and tested *before* touching the real network.

**Done when:** `FakeRegistry.getPackageMetadata("express")` returns canned version data you control, matching the real npm registry's response shape.

**Resources:**
- Real npm registry API shape (so your fake matches reality) — fetch `https://registry.npmjs.org/express` in a browser/curl and look at the JSON structure directly; also documented informally here: https://github.com/npm/registry/blob/master/docs/REGISTRY-API.md
- Test fixture / fake-server patterns in Node testing: https://nodejs.org/api/test.html (built-in `node:test` runner, if you're using it)

**Ask me for code:** `registry/` interface + `FakeRegistry` + fixture JSON files for a small dependency tree (e.g. synthetic A/B/C matching the conflict example from the architecture doc).

---

## Day 6 — Resolver (the core algorithm)

**Goal:** implement the BFS resolution algorithm: version selection, dedup, hoist-vs-nest conflict handling, cycle-safety.

**Done when:** the A→B^2.0.0→C^1.0.0, A→C^2.0.0 conflict scenario produces the correct graph (hoisted `C@2.x` + nested `C@1.x` under B) in a passing unit test, against `FakeRegistry`.

**Resources:**
- Re-read §5 of the architecture doc (the algorithm is fully specified there) before coding.
- npm's actual hoisting/dedup behavior explained (for intuition/comparison): https://docs.npmjs.com/cli/v7/configuring-npm/package-lock-json#hoisting
- Classic "dependency hell" / SAT-solver-style resolution background (optional deeper read, not required for MVP): https://research.swtch.com/version-sat

**Ask me for code:** `resolver/` implementation, plus the golden conflict-scenario unit test.

---

## Day 7 — Real npm registry client + network layer basics

**Goal:** `NpmRegistry` (real implementation of `Registry`), `NetworkClient` with `fetch`, timeout, and basic retry.

**Done when:** `NpmRegistry.getPackageMetadata("express")` hits the real registry and returns parsed metadata; a simulated network failure retries with backoff instead of failing immediately.

**Resources:**
- Node's native `fetch`: https://nodejs.org/api/globals.html#fetch
- `AbortController`/timeout pattern with fetch: https://developer.mozilla.org/en-US/docs/Web/API/AbortController
- Exponential backoff + jitter explainer: https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/

**Ask me for code:** `network/` client with retry/backoff/timeout, `registry/NpmRegistry.ts`.

---

## Day 8 — Concurrency pool + download progress

**Goal:** bounded `ConcurrencyPool` shared across metadata + tarball fetches, plus streamed download with progress + integrity hashing while writing.

**Done when:** installing 30+ packages never has more than N (config-controlled) requests in flight at once, and a downloaded tarball's SHA-512 is computed during the stream, not after re-reading the whole file.

**Resources:**
- Semaphore / concurrency-limiter pattern in JS (concept, then write your own — small enough not to need a library): https://blog.logrocket.com/limiting-concurrent-requests-node-js/
- Node streams + hashing while writing (`crypto.createHash` piped alongside `fs.createWriteStream`): https://nodejs.org/api/crypto.html#class-hash

**Ask me for code:** `network/ConcurrencyPool.ts`, `network/downloadToFile` with streamed integrity verification.

---

## Day 9 — Content-addressable cache

**Goal:** `Cache` implementation: sharded `store/sha512/xx/rest`, temp-then-atomic-rename writes, corruption detection on read.

**Done when:** downloading the same package twice only hits the network once (second call is a cache hit); manually corrupting a stored file causes automatic re-download rather than a crash.

**Resources:**
- Content-addressable storage concept (git's object store is the classic reference, same idea): https://git-scm.com/book/en/v2/Git-Internals-Git-Objects
- pnpm's own store design writeup (good real-world reference, don't copy code, just concept): https://pnpm.io/motivation

**Ask me for code:** `cache/` module (`get`, `put`, `stats`), sharding logic.

---

## Day 10 — Flattener (npm-style layout planner)

**Goal:** walk the resolved `DependencyGraph` and produce a `LayoutPlan` describing where each package should physically live under `node_modules` (hoisted vs. nested).

**Done when:** for the conflict-scenario graph from day 6, the plan correctly puts `C@2.x` at top-level `node_modules/C` and `C@1.x` at `node_modules/B/node_modules/C`.

**Resources:**
- npm v7+ hoisting algorithm docs (this is literally the algorithm you're implementing a simplified version of): https://docs.npmjs.com/cli/v7/configuring-npm/package-lock-json#hoisting
- Node's own module resolution algorithm (why hoisting works at all — `require` walks up `node_modules` dirs): https://nodejs.org/api/modules.html#all-together

**Ask me for code:** `installer/Flattener.ts`.

---

## Day 11 — Installer: extraction + atomic install

**Goal:** download-or-cache-hit → extract tarball with path-traversal protection → atomic rename into final `node_modules` location.

**Done when:** a malicious fixture tarball containing a `../../evil` entry is rejected (`ExtractionError`), and a crash simulated mid-extraction never leaves a half-written package at its real path (only in a `.yonghee-tmp` dir, which cleanup removes).

**Resources:**
- tar format + safe extraction concerns (this is the single highest-value security read for this project): https://snyk.io/blog/zip-slip-vulnerability/ (the "zip slip" writeup — same vulnerability class applies to tar)
- Node tar libraries — you'll likely use `tar` (npm package) for extraction rather than hand-rolling a tar parser: https://www.npmjs.com/package/tar

**Ask me for code:** `installer/Installer.ts`, path-traversal guard in `security/`.

---

## Day 12 — Lockfile

**Goal:** generate/read/validate `yonghee-lock.json`, reconcile against an existing lockfile + changed manifest.

**Done when:** running install twice produces a byte-identical lockfile; changing one dependency's range in `package.json` only touches the affected subtree of the lockfile, not the whole file.

**Resources:**
- `package-lock.json` v3 format reference (for structural inspiration, not copying): https://docs.npmjs.com/cli/v10/configuring-npm/package-lock-json
- JSON canonicalization / stable key ordering (for reproducible byte-identical output): https://www.rfc-editor.org/rfc/rfc8785 (only if you want true canonical JSON; a simpler sorted-keys serializer is enough for MVP)

**Ask me for code:** `lockfile/` reader/writer/reconciler.

---

## Day 13 — CLI layer + install/init end-to-end

**Goal:** wire `bin/yonghee.ts` composition root, CLI parser, `InitCommand`, `InstallCommand`, get `yonghee install express` working against the *real* npm registry end-to-end.

**Done when:** in a scratch directory, `yonghee init` then `yonghee install express` produces a working `node_modules/express` you can actually `require`/`import` in a throwaway script.

**Resources:**
- `commander` docs (recommended CLI parsing library): https://github.com/tj/commander.js
- Node "shebang" + `bin` field for a runnable global CLI: https://docs.npmjs.com/cli/v10/configuring-npm/package-json#bin

**Ask me for code:** `cli/`, `commands/InitCommand.ts`, `commands/InstallCommand.ts`, `bin/yonghee.ts`.

---

## Day 14 — Remaining commands

**Goal:** `uninstall`, `update`, `list`, `run`, `info`, `cache` (stats/clean).

**Done when:** the full command set from the architecture doc's MVP+V1 scope works against a real small project.

**Resources:**
- `npm-run-script` behavior reference (for `run`'s semantics — PATH injection of `node_modules/.bin`, etc.): https://docs.npmjs.com/cli/v10/commands/npm-run-script
- Table-formatted CLI output (for `list`) — `cli-table3` or just hand-rolled column alignment: https://www.npmjs.com/package/cli-table3

**Ask me for code:** any/all of `commands/UninstallCommand.ts`, `UpdateCommand.ts`, `ListCommand.ts`, `RunCommand.ts`, `InfoCommand.ts`, `CacheCommand.ts`.

---

## Day 15 — Tests, polish, buffer

**Goal:** integration tests against the fake registry (install/uninstall/failed-download/corrupted-package/cache-hit/lockfile-reproduction from the architecture doc's §21), README, and a pass fixing whatever slipped from earlier days.

**Done when:** `npm test` runs a meaningful suite covering the resolver conflict case, an end-to-end install/uninstall cycle, and at least one failure-mode test (corrupted download, failed network).

**Resources:**
- Node's built-in test runner (if not already using it): https://nodejs.org/api/test.html
- Writing good integration tests for CLIs (spawn + assert stdout/exit code): https://github.com/vitest-dev/vitest or `node:child_process.execFile` directly for a zero-dependency approach.

**Ask me for code:** test suite scaffolding, any fixture files you're missing, README draft.

---

## After Day 15 (explicitly deferred, per the original architecture doc)

- Workspaces/monorepo support
- pnpm-style content-addressable + symlink node_modules as a selectable strategy
- `yonghee audit`
- Private/custom/mirror registries + auth
- Multi-process cache locking
- JSON structured logs, plugin system for lifecycle hooks

---

## General learning resources (not day-specific)

- **npm's own CLI source** — the real thing, useful to peek at when stuck on an edge case (don't copy wholesale, but great for "how did they actually handle this"): https://github.com/npm/cli
- **pnpm source** — if you get to the V2 content-addressable strategy later: https://github.com/pnpm/pnpm
- **"How npm works" deep dives** — search "npm internals node_modules resolution algorithm" for several long-form explainer articles; useful before Day 6 and Day 10 specifically.
- **Node.js official guides** (streams, fs, child_process, test runner): https://nodejs.org/en/learn

---

Whenever you're ready, tell me which day you're on (e.g. **"day 1 code please"** or **"give me the resolver from day 6"**) and I'll write the actual implementation files for that slice, following the interfaces from the architecture doc.