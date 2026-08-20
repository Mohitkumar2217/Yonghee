# mypm — Architecture Document

Version: 0.1 (pre-implementation)
Status: **Architecture only — no implementation code included, per project rules.**

---

## 1. High-Level Architecture

`mypm` is organized as a layered system. Each layer only talks to the layer directly below it through an interface, never reaching past it. This is what lets us later swap the registry, the node_modules strategy, or the network stack without touching the resolver or CLI.

```
┌─────────────────────────────────────────────────────────┐
│ CLI Layer            (arg parsing, output formatting)    │
├─────────────────────────────────────────────────────────┤
│ Command Layer         (InstallCommand, UninstallCommand…)│
├─────────────────────────────────────────────────────────┤
│ PackageManager (Application Service / Orchestrator)      │
├─────────────────────────────────────────────────────────┤
│ Resolver │ Lockfile │ Cache │ Installer │ Security        │
├─────────────────────────────────────────────────────────┤
│ Registry Client │ Network │ Filesystem │ Manifest         │
├─────────────────────────────────────────────────────────┤
│ OS: disk, sockets, processes                              │
└─────────────────────────────────────────────────────────┘
```

Core principle: **domain logic (resolution, graph construction, lockfile semantics) has zero direct dependency on Node's `fs`/`http` modules.** It depends only on the `FileSystem` and `Registry`/`NetworkClient` interfaces defined in `core/`. Concrete implementations are injected at the composition root (`bin/mypm.ts`).

---

## 2. Component Diagram

```
                         ┌────────────┐
                         │    CLI     │
                         └─────┬──────┘
                               │
                       ┌───────▼────────┐
                       │   Commands     │  InstallCommand, UninstallCommand,
                       │                │  UpdateCommand, ListCommand, RunCommand…
                       └───────┬────────┘
                               │
                       ┌───────▼────────┐
                       │ PackageManager │  orchestrates a full operation
                       └──┬───────┬───┬─┘
             ┌────────────┘       │   └─────────────┐
     ┌───────▼──────┐    ┌────────▼──────┐   ┌───────▼───────┐
     │   Resolver    │    │   Lockfile    │   │   Installer   │
     │ (graph build) │    │  read/write   │   │ (fs writer)   │
     └───────┬───────┘    └───────────────┘   └───────┬───────┘
             │                                          │
     ┌───────▼───────┐                          ┌───────▼───────┐
     │   Registry     │◄────────┐                │     Cache     │
     │  (abstraction) │         │                │ (content-addr)│
     └───────┬────────┘         │                └───────┬───────┘
             │                  │                         │
     ┌───────▼───────┐  ┌───────▼───────┐         ┌───────▼───────┐
     │ NpmRegistry    │  │ NetworkClient │         │  FileSystem    │
     │ (impl)         │  │ (fetch/retry) │         │  (impl)        │
     └────────────────┘  └───────────────┘         └────────────────┘

     Cross-cutting: Config, Logging, Errors, Security — used by every layer.
```

---

## 3. Module Dependency Diagram

Arrows mean "depends on / imports from." No arrow should ever point rightward-to-leftward across layers (no cycles).

```
cli  →  commands  →  core (PackageManager)
core →  resolver, lockfile, installer, cache, registry, config, logging, errors
resolver   → semver, graph, registry (interface), manifest
graph      → (no dependencies on other domain modules — pure data structure)
installer  → filesystem (interface), cache, security, graph
cache      → filesystem (interface), security (integrity)
registry   → network (interface), manifest (types), errors
network    → config (timeouts/proxy), errors
lockfile   → graph, manifest, semver
manifest   → semver, errors
filesystem → (leaf; wraps node:fs/promises)
security   → (leaf; hashing, path validation)
config     → (leaf; reads env/files)
logging    → (leaf)
errors     → (leaf; no dependencies — everything can throw these)
```

`graph`, `errors`, `security`, `filesystem`, `network`, `config`, `logging` are **leaf modules**: they have no dependency on domain concepts, which is what makes the domain layer (resolver/installer/lockfile) unit-testable with fakes.

---

## 4. Data-Flow Diagram: `mypm install`

```
User runs `mypm install`
   │
   ▼
CLI parses argv → InstallCommand(options)
   │
   ▼
InstallCommand.execute()
   │
   ▼
PackageManager.install()
   │
   ├─► ManifestReader.read(package.json)         → Manifest
   ├─► LockfileReader.read(mypm-lock.json?)       → Lockfile | null
   │
   ▼
Resolver.resolve(manifest, existingLockfile)
   │   for each declared dependency:
   │     ├─► Registry.getPackageMetadata(name)     (network, cached)
   │     ├─► semver: pick best version matching range
   │     ├─► recurse into that version's own dependencies
   │     └─► add PackageNode + DependencyEdge to graph
   │   → DependencyGraph (fully resolved, deduped)
   │
   ▼
Lockfile.reconcile(graph)  → new/updated Lockfile object (in memory)
   │
   ▼
Installer.apply(graph)
   │
   ├─► for each node not already present in cache:
   │      Cache.get(integrity) miss → NetworkClient.download(tarballURL)
   │        → verify integrity (Security) → Cache.put(...)
   │   Cache.get(integrity) hit → skip network
   │
   ├─► FileSystem: build node_modules layout from graph (see §14)
   ├─► link/copy files from cache into node_modules (atomic per-package)
   ├─► run lifecycle scripts if enabled (see §10)
   │
   ▼
LockfileWriter.write(mypm-lock.json)   (only after installer succeeds)
   │
   ▼
CLI prints summary (added/removed/updated counts, warnings)
```

Key property: **the lockfile is only persisted after the filesystem mutation succeeds**, so a crash mid-install cannot produce a lockfile that lies about what's on disk.

---

## 5. Dependency-Resolution Algorithm

### 5.1 Graph representation

- **Node** = a specific resolved `(name, version)` pair, uniquely keyed as `"name@version"`.
- **Edge** = a directed relationship `parent → child` carrying the *requested range* and *dependency type* (`prod`, `dev`, `optional`, `peer`). The same two packages can have multiple edges from different parents.
- The graph is a **DAG for regular dependencies with cycle tolerance** (see 5.5) — it is *not* a tree, because many parents can point at the same node (deduplication), and cycles are legal in the npm ecosystem.

Conceptually:

```
Graph
 ├── nodes: Map<"name@version", PackageNode>
 └── edges: PackageNode → DependencyEdge[]
```

### 5.2 Traversal algorithm

Breadth-first, level by level, from the root manifest:

1. Push root's direct dependencies onto a work queue as `(name, range, requestedBy=root, type)`.
2. Pop an item. Fetch registry metadata for `name` (through the abstract `Registry`, cached in-memory per run).
3. Compute the **candidate version set** = all published versions satisfying `range` and not a prerelease unless explicitly requested.
4. Run **version selection** (5.3) to choose one version, considering versions already selected elsewhere in the graph.
5. If `name@chosenVersion` node doesn't exist yet, create it and enqueue *its* dependencies.
6. Add a `DependencyEdge(parent, chosenNode, range, type)`.
7. Repeat until queue empty.

BFS (rather than DFS) is chosen because it naturally resolves shared dependencies to the same version more often, minimizing duplication before deeper, more specific constraints are seen — closer to how npm's hoisting-friendly resolution behaves.

### 5.3 Version-selection algorithm

For a given package name requested with range `R` from parent `P`:

1. If a version of this package is **already selected anywhere in the graph** and it satisfies `R`, reuse it (dedupe). This is the default preference — minimizes installed size and duplicate module instances.
2. Otherwise, among versions satisfying `R`, pick the **highest non-prerelease version** (mirrors npm semantics).
3. If no version satisfies `R` at all → `VersionResolutionError`.
4. If dedupe (step 1) is not possible because an already-chosen version conflicts, and neither package tree can hoist to a single shared version, install both versions **side-by-side**, nested under whichever parent requested the conflicting one (see 5.4).

### 5.4 Conflict handling

Two dependents requiring incompatible ranges of the same package is **not an error** — it's the normal case node_modules nesting exists to solve:

- Attempt a single "hoisted" version at the top level that satisfies the *most* requesters.
- Any requester whose range isn't satisfied by the hoisted version gets a **private nested copy** resolved independently, scoped under that requester in the graph (and later, in node_modules).
- Peer dependencies are the exception: they are **not** auto-duplicated. A peer dependency range that can't be satisfied by anything in scope produces a warning (npm-like behavior) rather than a silent duplicate, since peer deps assume a single shared instance (e.g., React).

Example from the spec (A→B^2.0.0→C^1.0.0, A→C^2.0.0):
- C is requested as `^1.0.0` (by B) and `^2.0.0` (by A) — incompatible ranges, can't hoist to one version.
- Resolver installs `C@2.x` hoisted (satisfies A, the direct dependent) and a **nested** `C@1.x` inside B's own dependency scope (satisfies B).

### 5.5 Cycle detection

Circular dependencies (A→B→C→A) are legal (real packages do this). Because nodes are keyed by `name@version` and edges are only added, not walked recursively through mutable state, the BFS queue-based approach above naturally terminates: once `A@1.0.0` exists as a node, re-encountering an edge to it just adds another edge, it does not re-enqueue its dependencies again. We track a `visitedForExpansion: Set<nodeKey>` to guarantee each node's dependency list is only expanded once, which is what actually prevents infinite recursion — not the DAG shape itself.

### 5.6 Complexity

- Let `N` = number of resolved package versions, `E` = number of dependency edges.
- Metadata fetch: at most one network/cache call per unique `(name)` the resolver ever needs to inspect the version list of — memoized per run.
- Graph construction: `O(N + E)` after metadata is available, since each node's deps are expanded exactly once.
- Version selection per edge: `O(log V)` for a sorted version list (binary search for range satisfaction) — `V` = versions of that package.
- Overall dominated by network latency, not CPU; this is why concurrency (§18) matters more than algorithmic complexity here.

---

## 6. Dependency Graph Model

```
PackageNode
  key: string                // "name@version", unique
  name: string
  version: string
  dependencies: EdgeRef[]
  optionalDependencies: EdgeRef[]
  peerDependencies: EdgeRef[]
  integrity: string          // sha512-... once known
  resolvedURL: string        // tarball URL
  devOnly: boolean           // true if only reachable via devDependencies at root

DependencyEdge
  parent: PackageNode | "root"
  child: PackageNode
  requestedRange: string
  dependencyType: "prod" | "dev" | "optional" | "peer"
```

The graph is built once per operation and is **immutable after resolution** — the installer reads it but never mutates it, which keeps "what we resolved" and "what we're installing" auditable and testable independently.

### 6.1 Graph → node_modules transformation

A separate `Flattener` component walks the graph and produces a **physical layout plan**: a list of `{ node, targetPath }` entries. This is intentionally a distinct step from graph construction (SRP) — the same graph could be flattened differently (npm-style vs. pnpm-style) without re-resolving anything. See §14.

---

## 7. Lockfile Design

```json
{
  "lockfileVersion": 1,
  "rootManifestHash": "sha256-...",
  "packages": {
    "express@5.1.0": {
      "version": "5.1.0",
      "resolved": "https://registry.npmjs.org/express/-/express-5.1.0.tgz",
      "integrity": "sha512-...",
      "dependencies": { "body-parser": "^2.0.0", "..." : "..." },
      "optionalDependencies": {},
      "dev": false
    }
  },
  "dependencyTree": {
    "express": "express@5.1.0"
  }
}
```

Design notes:
- Keyed by `name@version` (not just `name`) so multiple installed versions of the same package are all representable.
- `rootManifestHash` is a hash of the normalized dependency fields of `package.json`, used purely to detect drift cheaply without re-parsing semver ranges.
- `dependencyTree` maps the *root's* direct dependency names to the resolved node key, so `mypm list` / `mypm info` can start traversal without re-resolving.

**Lifecycle:**
- **Generated**: after a successful `install` with no existing lockfile, or `update`.
- **Updated**: whenever resolution produces a graph that differs from the lockfile (new/removed/changed packages), and only after installer success (§4).
- **Validated on load**: `lockfileVersion` checked, `rootManifestHash` compared against current `package.json`. Mismatch → lockfile is treated as *stale*, not invalid; resolver re-resolves affected subtrees but tries to keep unaffected ones pinned (npm's "prefer existing lock entries when still valid" behavior).
- **`install` with existing valid lockfile**: resolution is skipped entirely for packages whose lock entry still satisfies the current manifest ranges — this is the fast, reproducible path (network only hits cache/registry for integrity re-verification, not fresh version resolution).
- **`package.json` changes**: resolver runs "hybrid" resolution — reuse lock entries for anything still valid, resolve fresh only for added/changed ranges, then rewrite the lockfile.
- **Migrations**: `lockfileVersion` bump triggers a `migrations/` chain (`v1→v2` transform functions) applied in order before use; unknown future versions cause a hard `LockfileError` rather than silent misinterpretation.

---

## 8. Cache Design

Content-addressable, so identical tarball content is only ever stored once regardless of which package/version "claims" it.

```
~/.mypm/
  cache/
    tmp/                       # in-progress downloads, never read from directly
  store/
    sha512/
      <first 2 chars>/<rest of hash>   # raw tarball bytes, immutable once written
  metadata/
    <registry-host>/<pkg-name>.json    # cached package metadata (TTL-based)
  logs/
    mypm-debug-<timestamp>.log
```

- **Cache key**: the package's `integrity` hash (sha512 of the tarball), *not* `name@version` — this is what makes it content-addressable and dedupes identical bytes published under different tags/versions.
- **Storage layout**: sharded by hash prefix (first 2 hex chars) to avoid huge flat directories, same trick pnpm/git use.
- **Lookup**: `Cache.get(integrity)` → if file exists at the derived path, re-verify hash lazily (or trust + periodic `mypm cache verify`) and return path.
- **Corruption detection**: on read, if `sha512(fileBytes) !== integrity`, treat as a cache miss, delete the corrupt entry, and re-download.
- **Eviction**: LRU by last-access timestamp stored in a small sqlite/JSON index; `mypm cache clean --max-size` or age-based (`--max-age`) prune. Eviction never removes an entry currently referenced by an in-progress install (reference-counted during the operation).
- **Offline mode** (`--offline` / `config.offline=true`): registry metadata and tarball fetches are served exclusively from `metadata/` and `store/`; a miss becomes a hard `NetworkError("offline mode: X not cached")` instead of a network attempt.
- **Downloads write to `cache/tmp/<random>`, then atomically rename into `store/sha512/...`** once integrity is verified — this is what prevents "the cache" from ever containing a half-written file.

---

## 9. Network Architecture

```
NetworkClient
 ├── get(url, opts): Promise<Response>
 ├── downloadToFile(url, destPath, opts): Promise<{integrity}>
 └── head(url): Promise<Headers>
```

- Built on the platform `fetch` (Node 18+ has it natively) wrapped with:
  - **Redirect following** (bounded, e.g. max 5 hops, to avoid redirect loops).
  - **Retry with exponential backoff + jitter** on transient errors (timeouts, 502/503/504, connection resets) — not on 4xx (those are real errors).
  - **Timeout** per request (configurable, default e.g. 30s for metadata, longer for large tarballs, or a byte-progress-based idle timeout).
  - **Concurrency limiting** via a semaphore (`p-limit`-style) shared across the whole install operation — a single `ConcurrencyPool` instance is injected, not re-created per call site, so the *global* number of in-flight requests is bounded (e.g. default 8–16), not per-package.
  - **Progress reporting**: `downloadToFile` accepts an `onProgress(bytesReceived, totalBytes)` callback, aggregated by the CLI into a single progress bar/summary line.
  - **Integrity verification**: streamed hashing while writing to `cache/tmp/...`; compared against the expected integrity from registry metadata before the atomic rename into the store.
  - **Proxy support**: honors `HTTPS_PROXY`/`HTTP_PROXY` env vars and an explicit `config.proxy`, applied at the fetch-agent level.

### 9.1 Concurrent downloads

- All downloadable work items (tarballs to fetch) are collected *after* the graph is fully resolved (so we know the full set up front, not discovering it incrementally).
- They're pushed into the shared `ConcurrencyPool` (bounded worker count). Each worker: cache check → (miss) → download → verify → store.
- Metadata requests during resolution use their *own* smaller pool (they're small/fast, but registries rate-limit; default lower concurrency, e.g. 5).

---

## 10. Security Model

- **Transport**: HTTPS only for the default npm registry; HTTP explicitly opt-in only for local/dev registries with a loud warning.
- **Integrity**: every tarball's SHA-512 (from registry metadata's `dist.integrity`, falling back to `dist.shasum`/SHA-1 for legacy packages) is verified before it's trusted into the cache or extracted. Mismatch → hard `IntegrityError`, install aborts, no partial extraction.
- **Path traversal protection during extraction**: every tar entry's resolved path is checked to stay within the target package directory (`path.resolve` + prefix check) before writing; entries with `..` segments, absolute paths, or symlinks pointing outside the sandbox are rejected (`ExtractionError`), not silently skipped — a rejected entry fails the whole package install so a partially-extracted malicious package can't linger.
- **Package name validation**: names must match npm's own naming rules (scoped `@scope/name` or plain, restricted charset, length limits) before ever being used to build a filesystem path or a URL — this closes a whole class of injection bugs.
- **Registry response validation**: metadata responses are validated against an expected shape (schema check) before use; unexpected/missing fields produce a clear error instead of `undefined` propagating into the resolver.
- **Lockfile integrity**: each lock entry's `integrity` is treated as authoritative during install-from-lock — if what's actually downloaded doesn't match the *lockfile's* hash (not just the registry's), that's also an `IntegrityError`, protecting against a compromised/altered registry response after the lockfile was generated.
- **Lifecycle scripts (`preinstall`/`install`/`postinstall`)** — explicit risk discussion:
  - These scripts run **arbitrary shell commands with the privileges of the `mypm` process**, which is exactly how real-world supply-chain attacks (e.g. malicious postinstall exfiltrating env vars/SSH keys) happen in the npm ecosystem.
  - Design stance: lifecycle scripts are **disabled by default** for transitive dependencies in early versions, with an explicit opt-in (`--allow-scripts` / an allowlist in `mypm` config, similar in spirit to pnpm's approach) rather than npm's historical "run everything by default."
  - When enabled, scripts should run with a **reduced environment** (don't blindly forward the full parent `process.env`), a **working-directory jail** to the package's own folder, and ideally a **timeout**, so a hung or malicious script can't stall the whole install indefinitely.
  - Longer-term (V2+): a config-driven allowlist/denylist of specific packages permitted to run scripts, and surfacing a warning listing *which* packages want to run scripts before they run, letting the user make an informed choice — never silent.
- **Auditing** (future): a `mypm audit` command cross-referencing resolved versions against a vulnerability database — explicitly out of scope for MVP/V1, listed under future work (§23).

---

## 11. Filesystem Abstraction

```
FileSystem (interface)
 ├── exists(path): Promise<boolean>
 ├── readFile(path): Promise<Buffer>
 ├── writeFile(path, data): Promise<void>
 ├── mkdir(path, {recursive}): Promise<void>
 ├── remove(path, {recursive}): Promise<void>
 ├── rename(from, to): Promise<void>
 ├── copy(from, to): Promise<void>
 └── atomicWrite(path, data): Promise<void>
```

- All domain code (installer, lockfile writer, cache) depends on this interface, never on `node:fs` directly. A `NodeFileSystem` implementation is the only thing that imports `node:fs/promises`, injected at the composition root. This is also what makes an in-memory `FakeFileSystem` possible for fast unit/integration tests (§19).
- **`atomicWrite`**: write to a sibling temp file (`path + '.tmp-' + random`) in the same directory (same filesystem/volume, so `rename` is atomic), `fsync` if practical, then `rename` over the target. Used for the lockfile and any single-file writes that must never be observed half-written.
- **Package installs** use a similar pattern at the directory level: extract into `node_modules/.mypm-tmp/<random>/`, and only `rename` the finished directory into its final `node_modules/<name>` location once extraction + verification succeed. A crash mid-extraction leaves an orphaned `.mypm-tmp` folder, never a half-populated real package folder — and `mypm install`/`mypm doctor` clean up stale `.mypm-tmp` dirs on start.
- **Recovery**: because the final rename is the only mutation visible to the rest of the system, "installation is transactional per package" — see §6 in the Installation Engine discussion below.

---

## 12. Installation Engine & Transactionality

```
CLI → Command Layer → PackageManager → Resolver → DependencyGraph → Installer → FileSystem
```

- Installer processes the flattened layout plan (§6.1) **package by package**, each package's install being its own atomic unit (temp-dir + rename, as above).
- A **manifest of "committed" installs for this run** is tracked in memory; if any package fails (download, integrity, extraction, or a required lifecycle script), the installer:
  1. Stops starting new package installs (in-flight ones from the concurrency pool are allowed to finish or are cancelled — see §18).
  2. Leaves already-committed (renamed-in) packages on disk — no destructive rollback of things that installed correctly, since node_modules is meant to converge, not be all-or-nothing.
  3. Does **not** write/update the lockfile (§7 rule).
  4. Reports precisely which packages succeeded/failed to the user, with a clear next step (`mypm install` again resumes — cache means already-downloaded packages aren't refetched).
- This is "transactional per package, best-effort at the whole-tree level" — a pragmatic middle ground: true whole-tree atomicity (stage everything, one final swap of the entire `node_modules`) is called out in §20 (rejected alternatives) as a V2 possibility, since it has real cost (disk space for a full shadow tree) that isn't justified for MVP.

---

## 13. CLI Architecture

```
mypm install express
      │
      ▼
CLI Parser  (argv → { command: "install", args: ["express"], flags: {...} })
      │
      ▼
InstallCommand.execute({ args, flags })
      │
      ▼
PackageManager.install({ packages: ["express"], ...options })
```

- **The CLI layer's only job**: parse argv, validate flag combinations that are purely syntactic (e.g. `--save-dev` and `--save-optional` together is nonsensical), format output (tables, progress, colors), and map thrown domain errors (§16) to exit codes + human messages. It must not decide *which version to install* or *how to build node_modules* — that's `PackageManager`/`Resolver`/`Installer`.
- **Framework recommendation**: use a lightweight, well-maintained argument parser (e.g. `commander` or `citty`-style) rather than hand-rolling a parser. Justification: argument parsing is a solved, low-risk problem — a mature library correctly handles `--flag=value` vs `--flag value`, negated booleans, subcommand help text, and `--` passthrough (needed for `mypm run <script> -- --extra-arg`) with far less code than reinventing it, and it's easily swappable behind the thin `CLI Parser` module without leaking into commands. A fully custom parser is justified only if we later need CLI behavior no library supports well — not the case here.
- Each subcommand (`install`, `uninstall`, `update`, `list`, `run`, `info`, `cache`, `init`) is its own `Command` class/object implementing a common `Command { execute(ctx): Promise<ExitCode> }` interface, registered in a command table — adding a new command means adding one file + one registration line, not touching a giant switch statement.

---

## 14. package.json / PackageManifest

```
PackageManifest
 ├── name: string
 ├── version: string
 ├── dependencies: Record<name, range>
 ├── devDependencies: Record<name, range>
 ├── optionalDependencies: Record<name, range>
 ├── peerDependencies: Record<name, range>
 ├── scripts: Record<scriptName, command>
 └── raw: object   // full parsed JSON, preserved for round-tripping unknown fields
```

- `ManifestReader.read(path)` parses and **validates**: required `name`/`version` presence and format, that dependency values are syntactically valid ranges (delegated to the semver module), and that `scripts` values are strings. Invalid manifests fail fast with a `ManifestError` naming the exact field.
- Writing back to `package.json` (e.g. `mypm install express --save`) preserves the `raw` object's key ordering and any fields `mypm` doesn't understand (e.g. `browserslist`, `engines`) by patching only the touched fields — never a full round-trip re-serialization that could reorder/drop things.

---

## 15. Semver Subsystem

**Decision: use a mature existing library (`semver`, the same one npm itself uses) rather than implementing our own parser/range-matcher for v1.**

Reasoning:
- Semver range syntax (`^`, `~`, `x`/`*` ranges, hyphen ranges, prerelease precedence rules) has a lot of standardized-but-fiddly edge cases (e.g. how prereleases interact with ranges, how `^0.x.y` behaves differently from `^1.x.y`). Re-implementing this correctly is a significant, low-differentiation effort — it's not where `mypm`'s value is.
- The `semver` package is battle-tested against the exact ecosystem (npm registry data) we're targeting, which minimizes the risk of subtle incompatibility with real-world `package.json` ranges.
- Architecturally, this is fully hidden: a thin `src/semver/index.ts` wrapper exposes only the functions the rest of the codebase needs (`satisfies(version, range)`, `maxSatisfying(versions, range)`, `parse`, `compare`). If we ever have a strong reason (bundle size, licensing, custom range extensions) to swap it, only this one file changes — nothing in the resolver imports the underlying library directly.

---

## 16. node_modules Strategy

| Strategy | How it works | Pros | Cons |
|---|---|---|---|
| **npm-style nested/hoisted** | Flat top-level `node_modules` where possible (hoisting), with nested `node_modules` inside a package's own folder for conflicting versions. | Maximum compatibility — every tool that assumes Node's default resolution algorithm (`require`/`import` walking up `node_modules`) just works, no extra config. Simple mental model. | Can produce very large/deep trees; historically allowed "phantom dependencies" (using a hoisted package you never declared). |
| **pnpm-style content-addressable store + symlinks** | Real files live once in a global content-addressable store; each project's `node_modules` is a tree of symlinks into that store, with a strict flat/nested split enforcing "you can only require what you declared." | Massive disk savings across projects, strict correctness (no phantom deps), fast installs on cache hit. | Symlinks can trip up tools that don't handle them well (some bundlers, some Windows edge cases historically); more complex to implement correctly; a bigger lift for v1. |
| **Yarn Plug'n'Play** | No `node_modules` at all — a generated `.pnp.cjs` map tells Node exactly which zip/dir each `require` resolves to, via a custom resolution hook. | Fastest installs, no node_modules bloat at all, strong correctness guarantees. | Breaks tools that assume physical `node_modules` exists (a large fraction of the ecosystem, historically); requires a loader hook; steepest compatibility cost. |

**Decision for v1: npm-style nested/hoisted `node_modules`.**

Justification: `mypm`'s stated goal is being a *credible, compatible* package manager for the existing npm ecosystem. Maximum out-of-the-box compatibility with the vast base of tooling that assumes a physical, hoisted `node_modules` matters more than the disk/speed wins of the other two strategies for an initial version — those optimizations are worth nothing if the tool doesn't work with people's existing build pipelines. The content-addressable **cache** (§8) already gives us most of the disk-savings benefit across projects even with npm-style linking, since we still avoid re-downloading/re-extracting identical tarballs — we just materialize (copy or hardlink) them into each project's tree rather than storing bytes only once globally the way pnpm's symlink approach does.

**Making this swappable later**: the `Flattener` (§6.1) is the *only* component that knows about "npm-style" layout. It consumes the resolved `DependencyGraph` (strategy-agnostic) and produces a `LayoutPlan` (`{ node, targetPath, linkType }[]`). A `PnpmStyleFlattener` implementing the same interface could be swapped in behind a config flag without touching the resolver, cache, or lockfile at all.

---

## 17. Workspaces (future, not v1)

```
root/
  package.json          // "workspaces": ["packages/*"]
  packages/
    api/package.json
    frontend/package.json
```

- A `WorkspaceManifest` layer sits above the single-package `PackageManifest`: it discovers member packages by glob, reads each one's manifest, and builds a combined dependency view.
- **Resolution implication**: a workspace member depending on a sibling workspace package (`"frontend": "workspace:*"`) resolves to a **symlink to the sibling's source directory**, not a registry fetch — the resolver needs a `WorkspaceRegistry`-like source alongside the real npm `Registry`, selected per-dependency based on whether the range uses the `workspace:` protocol.
- External dependencies shared across workspace members get resolved and hoisted **once at the root**, following the same version-selection/conflict rules as §5, just with multiple "root manifests" (one per member) feeding the initial BFS queue instead of one.
- Explicitly deferred past v1 — the graph/resolver design above doesn't need to change shape to support it later, only gain an additional root-discovery step and dependency source type, which is why it's safe to defer.

---

## 18. Error Handling

```
MyPmError (base)
 ├── PackageNotFoundError
 ├── VersionResolutionError
 ├── DependencyConflictError
 ├── NetworkError
 ├── IntegrityError
 ├── ExtractionError
 ├── LockfileError
 ├── FilesystemError
 ├── ManifestError
 └── ConfigError
```

- Every custom error carries: a stable `code` (for programmatic handling/tests), a human `message`, and optional `context` (e.g. package name/version, file path) — never just a raw string throw.
- **Propagation**: lower layers throw the most specific error they can (`Registry` throws `PackageNotFoundError`/`NetworkError`; `Resolver` throws `VersionResolutionError`/`DependencyConflictError`; `Cache`/tar extraction throws `IntegrityError`/`ExtractionError`; `Lockfile` throws `LockfileError`). Layers above **don't swallow and rewrap** unnecessarily — they let known `MyPmError` subclasses bubble, and only wrap *unexpected* errors (e.g. a raw `fs` error that slipped through) into a generic `FilesystemError` at the boundary where they occur, so nothing reaches the CLI as an unrecognized native error.
- **CLI translation**: a single `formatError(error)` function maps each known error code to a user-facing message + suggested next step (e.g. `IntegrityError` → "Downloaded package failed verification — try `mypm cache clean` and retry") and a process exit code. Unknown/unexpected errors get a generic "please file a bug" message plus (only in `--verbose`) the stack trace — never a raw stack trace by default.

---

## 19. Logging

```
Logger
 ├── debug(msg, meta?)
 ├── info(msg, meta?)
 ├── warn(msg, meta?)
 └── error(msg, meta?)
```

- A single injected `Logger` instance (interface, so tests can substitute a capturing fake) is threaded through the layers instead of scattered `console.log`. Default level: `info`. `--verbose` → `debug`. `--quiet` → `error` only.
- Structured: `meta` is a plain object (e.g. `{ package: "express", version: "5.1.0" }`), enabling future JSON log output (`--json`) for tooling/CI consumption without changing call sites.
- Progress bars/spinners are a *presentation* concern living in the CLI layer, driven by events the logger/PackageManager emits — domain code never decides *how* progress is rendered, only that an event occurred.

---

## 20. Concurrency Model

- **Concurrency limits**: a single shared `ConcurrencyPool(maxConcurrent)` (semaphore-based) is used for (a) metadata fetches during resolution and (b) tarball downloads during install — two separate pool instances with independently configurable limits, since metadata calls are cheap/small and tarballs are heavy.
- **Promise scheduling**: work items are queued as thunks (`() => Promise<T>`); the pool pulls the next thunk whenever a slot frees up. This is a standard bounded-worker-pool pattern, not manual `Promise.all` batching, so slow items don't block starting fast ones behind them.
- **Cancellation**: an `AbortController` is created per top-level operation (one `mypm install` invocation); it's threaded into every `fetch` call. If a fatal error occurs (e.g. integrity failure on a package with no possible retry), the controller aborts remaining in-flight requests for that operation rather than leaving them running to a result nobody will use.
- **Retry behavior**: retries (§9) are per-request, bounded (e.g. 3 attempts, exponential backoff), and only for classified-transient errors — retries never restart the whole install, just the one failed HTTP call.
- **Race conditions**: because each package's install writes to a *unique temp directory* before an atomic rename (§11), two concurrent installs of the same package name+version within one run can't corrupt each other — worst case is a small amount of duplicated work if both start before either finishes (acceptable; correctness > avoiding a redundant download in that rare case). Deduping *starting* the same download twice is a nice-to-have optimization (an in-flight-download map keyed by integrity) noted for V1, not required for correctness in MVP.
- **Shared cache locking**: because the cache write path is temp-file → atomic rename into a content-addressed, immutable path, and identical content always resolves to the identical target path, no explicit file lock is needed for cache **writes** — worst case is a harmless duplicate rename (last one wins, both had identical verified bytes). A lightweight lock *is* needed for the cache's LRU/index metadata file (e.g. `metadata/index.json`) since that's a shared mutable file — protected with the same atomic-write pattern (§11) plus, if multiple `mypm` processes could run concurrently on the same machine, an OS-level advisory lock file (`store/.lock`) is a noted V1/V2 hardening item.

---

## 21. Testing Architecture

**Unit tests** (fast, no network/disk — use fakes for `FileSystem`/`Registry`/`NetworkClient`):
- `semver` wrapper: range satisfaction edge cases (prereleases, `0.x` special-casing).
- `resolver`: given canned metadata responses (in-memory fake registry), assert the produced graph — including the A/B/C conflict example from §5.4 as a golden test.
- `graph`: node/edge dedup, cycle handling.
- `lockfile`: generation, validation against a changed manifest, migration chain.
- `cache`: hit/miss, corruption detection triggers re-download, eviction ordering.
- `manifest`: parsing/validation error cases (missing name, malformed range).

**Integration tests** (real filesystem in a temp dir, fake/local registry — no real network):
- Install a package with transitive deps end to end against the fake registry, assert resulting `node_modules` layout + lockfile.
- Uninstall removes exactly the expected files, leaves shared deps used by others intact.
- Simulated failed download (fake registry returns 500 then times out) → install aborts cleanly, no lockfile written, no orphaned temp dirs left (`mypm doctor` clean check).
- Corrupted package (fake registry serves bytes not matching its own advertised integrity) → `IntegrityError`, nothing extracted.
- Cache hit path: second install of the same package skips the fake registry's tarball endpoint entirely (assert via request-count spy).
- Lockfile reproducibility: install twice from the same lockfile on a "fresh" temp `~/.mypm` → byte-identical resulting lockfile.

**End-to-end tests** (spawn the real built CLI binary as a subprocess, against the local fake registry):
```
mypm init
mypm install express
mypm list
mypm uninstall express
```
Asserts on stdout/exit codes/filesystem state, closest to what a real user experiences.

**Local fake registry for deterministic tests**: a small Express/Fastify (or even `http.createServer`) test-only server, seeded from fixture JSON files (`fixtures/registry/express.json` etc., including tiny synthetic tarballs generated once and checked in or generated at test-setup time) that serves the same `GET /:pkg`, `GET /:pkg/-/:pkg-:version.tgz` shape as the real npm registry. Tests spin it up on an ephemeral port, point `mypm`'s registry config at it, and tear it down after — this is what makes integration/e2e tests both deterministic and offline-runnable in CI.

---

## 22. Observability

- `mypm doctor`: checks `~/.mypm` structure integrity, orphaned temp dirs, lockfile/manifest consistency, registry reachability (a lightweight HEAD ping), cache index consistency — prints actionable findings, doesn't auto-fix without `--fix`.
- `mypm cache stats`: entry count, total size, hit-rate stats (if we track them), oldest/newest entries.
- `mypm config list`: resolved effective configuration with each value's **source** annotated (flag/env/project/user/default) — critical for debugging "why is it using the wrong registry."
- `--verbose`: emits `debug`-level structured logs, including every network request made (URL, status, timing) and every resolver decision (which version was chosen and why — dedup vs. fresh pick vs. nested-conflict).

---

## 23. Configuration Architecture

Precedence (highest wins):

```
CLI flags  >  environment variables (MYPM_*)  >  project config (.mypmrc / package.json "mypm" field)  >  user config (~/.mypmrc)  >  built-in defaults
```

- A single `ConfigResolver` merges all five sources into one immutable `ResolvedConfig` object at startup, computed once per invocation and passed down (dependency-injected), rather than each module reading env vars independently — this is also what makes `mypm config list`'s source-annotation possible.
- Config surface (v1): `registry` (URL), `cacheDir`, `concurrency` (metadata + download limits), `timeout`, `proxy`, `strictSSL`, `offline`, `allowScripts` (§10).

---

## 24. Project Structure

```
mypm/
├── bin/
│   └── mypm.ts                # composition root: wires concrete impls, invokes CLI
├── src/
│   ├── cli/                   # argv parsing, output formatting, error → message mapping
│   ├── commands/               # InstallCommand, UninstallCommand, UpdateCommand, ListCommand,
│   │                            # RunCommand, InfoCommand, CacheCommand, InitCommand
│   ├── core/                   # PackageManager orchestrator; shared interfaces (Registry, FileSystem, etc.)
│   ├── registry/                # Registry interface + NpmRegistry implementation
│   ├── resolver/                # dependency resolution algorithm (§5)
│   ├── graph/                   # PackageNode / DependencyEdge / DependencyGraph (pure data structure)
│   ├── installer/                # Flattener, Installer (fs materialization, lifecycle scripts)
│   ├── cache/                    # content-addressable store, index/LRU
│   ├── lockfile/                  # read/write/validate/migrate
│   ├── filesystem/                 # FileSystem interface + NodeFileSystem impl
│   ├── network/                     # NetworkClient, ConcurrencyPool, retry/backoff
│   ├── manifest/                     # PackageManifest parsing/validation
│   ├── semver/                        # thin wrapper around the `semver` library
│   ├── config/                         # ConfigResolver, config schema
│   ├── security/                        # integrity verification, path traversal guard, name validation
│   ├── logging/                          # Logger interface + console implementation
│   └── errors/                            # MyPmError hierarchy
├── tests/
│   ├── unit/                    # mirrors src/ structure
│   ├── integration/             # uses fake registry + temp dirs
│   ├── e2e/                     # spawns built CLI binary
│   └── fixtures/
│       └── registry/            # canned metadata + tiny tarballs for the fake registry
├── package.json
├── tsconfig.json
├── .eslintrc / eslint.config.js
├── .prettierrc
└── README.md
```

This differs slightly from the prompt's suggested structure only by adding `semver/` explicitly (it's important enough to be its own seam, per §15) and a `fixtures/` folder under tests (needed for the fake-registry strategy in §21).

---

## 25. Important Interfaces (signatures only — no implementation)

```ts
// core/registry.ts
interface Registry {
  getPackageMetadata(name: string): Promise<PackageMetadata>;
  getPackageVersion(name: string, version: string): Promise<VersionMetadata>;
  getTarballURL(name: string, version: string): Promise<string>;
  downloadPackage(name: string, version: string, destPath: string): Promise<{ integrity: string }>;
}

// core/filesystem.ts
interface FileSystem {
  exists(path: string): Promise<boolean>;
  readFile(path: string): Promise<Buffer>;
  writeFile(path: string, data: Buffer | string): Promise<void>;
  mkdir(path: string, opts?: { recursive?: boolean }): Promise<void>;
  remove(path: string, opts?: { recursive?: boolean }): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  copy(from: string, to: string): Promise<void>;
  atomicWrite(path: string, data: Buffer | string): Promise<void>;
}

// core/network.ts
interface NetworkClient {
  get(url: string, opts?: RequestOpts): Promise<Response>;
  downloadToFile(url: string, destPath: string, opts?: DownloadOpts): Promise<{ integrity: string }>;
}

// resolver/resolver.ts
interface Resolver {
  resolve(manifest: PackageManifest, existingLockfile: Lockfile | null): Promise<DependencyGraph>;
}

// installer/installer.ts
interface Installer {
  apply(graph: DependencyGraph, opts: InstallOptions): Promise<InstallResult>;
}

// cache/cache.ts
interface Cache {
  get(integrity: string): Promise<string /* path */ | null>;
  put(integrity: string, sourcePath: string): Promise<string /* stored path */>;
  stats(): Promise<CacheStats>;
}

// commands/command.ts
interface Command {
  execute(ctx: CliContext): Promise<number /* exit code */>;
}
```

---

## 26. Sequence Diagram: `mypm install express`

```
User      CLI      InstallCmd   PackageMgr   Resolver   Registry   Cache   NetworkClient   Installer   FS      Lockfile
 │         │            │            │           │          │        │          │             │        │          │
 │ install │            │            │            │          │        │          │             │        │          │
 │────────►│            │            │            │          │        │          │             │        │          │
 │         │──execute──►│            │            │          │        │          │             │        │          │
 │         │            │──install──►│            │          │        │          │             │        │          │
 │         │            │            │──resolve──►│          │        │          │             │        │          │
 │         │            │            │            │─getMeta─►│        │          │             │        │          │
 │         │            │            │            │◄─────────│        │          │             │        │          │
 │         │            │            │            │ (repeat per dep, builds graph)              │        │          │
 │         │            │            │◄───graph────│          │        │          │             │        │          │
 │         │            │            │──apply(graph)──────────────────────────────►│             │        │          │
 │         │            │            │              │        │◄──get(integrity)───│             │        │          │
 │         │            │            │              │        │  (miss)            │             │        │          │
 │         │            │            │              │        │         │──download(url)─────────────────────────────────
 │         │            │            │              │        │◄────────│ verify + put            │        │          │
 │         │            │            │              │        │         │                          │──extract to tmp─►│
 │         │            │            │              │        │         │                          │──atomic rename──►│
 │         │            │            │◄───InstallResult────────────────────────────│             │        │          │
 │         │            │            │──write(lockfile)──────────────────────────────────────────────────────────────►│
 │         │            │◄───summary─│            │          │        │          │             │        │          │
 │         │◄──print────│            │            │          │        │          │             │        │          │
 │◄────────│            │            │            │          │        │          │             │        │          │
```

---

## 27. Trade-offs and Rejected Alternatives

| Decision | Chosen | Rejected alternative | Why rejected (for now) |
|---|---|---|---|
| node_modules strategy | npm-style nested | pnpm content-addressable symlinks | Higher implementation cost + symlink compatibility risk for v1; can be added later behind the `Flattener` seam. |
| Semver | existing `semver` library | hand-rolled parser | Low differentiation, high edge-case risk; not core to `mypm`'s value proposition. |
| Whole-tree install atomicity | per-package atomic + best-effort tree | full shadow-tree-then-swap | Needs 2x disk during install; complexity/benefit ratio not justified for MVP. |
| Lifecycle scripts | opt-in / restricted by default | run everything by default (classic npm) | Matches the explicit security requirement in the spec; reduces default supply-chain attack surface. |
| CLI parsing | mature library (e.g. commander) | custom parser | Argument parsing is solved; a library covers subcommands/flags/`--` passthrough more robustly for less code. |
| Workspaces | deferred to post-v1 | build in from day one | Adds root-discovery + multi-source resolution complexity before the single-package path is solid; graph model already accommodates it later without rework. |
| Cache addressing | content-addressable by integrity hash | path/name-addressable (`name/version/`) | Dedupes identical bytes across differently-named/tagged releases; matches how integrity verification already works, so the cache key and the security check reuse the same hash. |

---

## 28. MVP Scope

- `mypm init`, `mypm install` (no args — install from manifest/lockfile), `mypm install <pkg>` (latest), `mypm --version`.
- Registry: npm public registry only, via the `Registry` interface (impl swappable later, not exposed yet).
- Resolver: full algorithm from §5, including conflict/dedup/nested handling — this is core, not deferred.
- Semver: via `semver` library, full range support.
- node_modules: npm-style nested/hoisted only.
- Lockfile: generation + validation, no migrations yet (only `lockfileVersion: 1` exists).
- Cache: content-addressable store, no eviction policy yet (grows unbounded; `mypm cache clean` is manual-only).
- Networking: retries, timeout, concurrency limit, integrity check. No proxy support yet.
- Security: HTTPS-only, integrity verification, path-traversal protection, name validation. Lifecycle scripts **disabled entirely** (not even opt-in yet).
- CLI: install/init only, `--verbose`/`--quiet`.
- Tests: unit (semver, resolver, graph, manifest) + a handful of integration tests against the fake registry.

## 29. V1 Scope (post-MVP)

- Remaining commands: `uninstall`, `update`, `list`, `run`, `info`, `cache` (stats/clean).
- Lockfile migrations framework (even if only v1 exists, the chain mechanism is built).
- Cache eviction (LRU) + corruption self-healing.
- Proxy support, offline mode.
- Lifecycle scripts: opt-in with restricted environment/timeout.
- `mypm doctor`, `mypm config list`.
- Full e2e test suite spawning the real binary.
- Configuration hierarchy fully implemented (all 5 layers).

## 30. Future V2 Features

- Workspaces/monorepo support (§17).
- pnpm-style content-addressable + symlink node_modules strategy as a selectable alternative (behind the existing `Flattener` seam).
- `mypm audit` (vulnerability database cross-reference).
- Private/custom/mirror registry support, auth (tokens, `.npmrc`-compatible credentials).
- Parallel-safe multi-process locking on the shared cache (advisory OS lock).
- JSON structured log output for CI tooling.
- Plugin system for custom lifecycle hooks.

---

## 31. Step-by-Step Implementation Roadmap

1. **Foundations**: `errors/`, `logging/`, `config/`, `filesystem/` (interface + Node impl + in-memory fake), project scaffolding (TS strict, ESLint, Prettier, test runner).
2. **Manifest + semver**: `manifest/`, `semver/` wrapper, unit tests.
3. **Graph**: `graph/` pure data structures, unit tests (dedup, cycle-safety).
4. **Registry (fake first)**: `registry/` interface + an in-memory `FakeRegistry` for tests, then `NpmRegistry` real implementation backed by `network/`.
5. **Network layer**: `network/` client with retry/timeout/concurrency pool.
6. **Resolver**: implement §5 algorithm against the fake registry; this is the algorithmic core — thorough unit tests including the A/B/C conflict scenario.
7. **Cache**: content-addressable store + integrity verification, backed by `filesystem/`.
8. **Installer**: `Flattener` (npm-style) + `Installer` (download via cache, extract safely, atomic rename).
9. **Lockfile**: generation/validation, wired into install flow's success path.
10. **CLI + commands**: `init`, `install` end-to-end, wiring the composition root in `bin/mypm.ts`.
11. **Integration + e2e tests**: local fake registry server, temp-dir installs, the full MVP command set.
12. **Round out V1 commands**: `uninstall`, `update`, `list`, `run`, `info`, `cache`.
13. **Security hardening pass**: lifecycle scripts (opt-in), config-driven allow/deny, `mypm doctor`.
14. **Polish**: `--verbose`/`--quiet` everywhere, `mypm config list`, README, packaging (`bin` entry, publishing to npm itself).

---

**Next step, per project rules**: waiting for `IMPLEMENT PHASE 1` before writing any code. Phase 1 as scoped above would be step 1 of the roadmap (foundations: errors, logging, config, filesystem interface + Node/fake implementations, and project scaffolding) — let me know if you'd like a different starting slice.