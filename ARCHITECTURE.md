# Architecture of `yonghee`

`yonghee` is an independent, npm-compatible package manager for Node.js written in TypeScript (ES Modules). Its architecture is built around **strict dependency inversion**: domain logic (resolution, flattening, lockfile, caching, installation) never touches `node:fs`, `node:http`, or `console.*` directly. Instead, all side effects go through injected interfaces so every layer can be tested in isolation.

---

## 1. High-Level Architecture

```mermaid
flowchart TD
    CLI["CLI Entry (src/bin/yonghee.ts)"] --> Root["Composition Root (createPackageManager.ts)"]
    Root --> Cmd["Commands (src/commands/)"]
    Cmd --> PM["Core Orchestrator (PackageManager.ts)"]

    PM --> Resolver["Resolver (src/resolver/)"]
    PM --> Flattener["Flattener (src/flattener/)"]
    PM --> Installer["Installer (src/installer/)"]
    PM --> Lockfile["Lockfile (src/lockfile/)"]
    PM --> Scripts["ScriptRunner (src/core/)"]

    Resolver --> Registry["Registry Interface"]
    Registry --> NpmReg["NpmRegistry"]
    NpmReg --> Net["NetworkClient Interface"]

    Installer --> Cache["Cache Interface"]
    Installer --> Tar["TarExtractor Interface"]
    Installer --> Progress["ProgressReporter Interface"]
    Installer --> FS["FileSystem Interface"]
    Lockfile --> FS
```

---

## 2. End-to-End `yonghee install` Flow

```mermaid
sequenceDiagram
    actor User
    participant CLI as "CLI / InstallCommand"
    participant PM as "PackageManager"
    participant Res as "Resolver + Registry"
    participant Flat as "Flattener"
    participant Inst as "Installer + Cache"
    participant Lock as "LockfileWriter"

    User->>CLI: yonghee install
    CLI->>PM: install(options)
    PM->>Res: resolve(manifest)
    Res-->>PM: DependencyGraph
    PM->>Flat: flatten(graph)
    Flat-->>PM: LayoutPlan
    PM->>Inst: apply(graph, plan)
    loop For each layout entry
        Inst->>Inst: Check Cache by integrity hash
        alt Cache Miss
            Inst->>Res: downloadPackage(name, version)
            Inst->>Inst: Verify integrity & Cache.put()
        end
        Inst->>Inst: Extract to temp dir & atomic rename
        Inst-->>CLI: ProgressReporter.update()
    end
    Inst-->>PM: InstallResult
    alt No failures
        PM->>Lock: write yonghee-lock.json
    end
    PM-->>CLI: InstallSummary
    CLI-->>User: "added N package(s) in X.Xs"
```

---

## 3. Atomic Installer Pipeline

```mermaid
flowchart LR
    Entry["Layout Entry"] --> CacheCheck{"In Cache?"}
    CacheCheck -- "Yes" --> Extract["Extract to Temp Dir"]
    CacheCheck -- "No" --> Download["Download Tarball"]
    Download --> Verify["Verify Integrity Hash"]
    Verify --> PutCache["Store in Content-Addressable Cache"]
    PutCache --> Extract
    Extract --> Safety["Tar Path-Traversal Check"]
    Safety --> Rename["Atomic Rename to node_modules/"]
```

---

## 4. Module Breakdown

### `src/bin/` & `src/cli/` — Entry Point & Composition Root
- **`src/bin/yonghee.ts`**: Minimal executable entry point that reads `package.json` version and delegates to `run()`.
- **`src/cli/run.ts`**: Parses CLI arguments using `commander`, resolves configuration/environment, and dispatches to the appropriate `Command`.
- **`src/cli/createPackageManager.ts`**: The **production composition root**—the single place that instantiates concrete Node.js implementations (`NodeFileSystem`, `NodeNetworkClient`, `NpmRegistry`, `FileSystemCache`, `NodeTarExtractor`, `ConsoleLogger`, `TerminalProgressReporter`, `NodeScriptRunner`).
- **`src/cli/TerminalProgressReporter.ts`**: TTY-aware progress bar (`[====----] 50% (70/140) 1.2s / | pkg`) using `\r\x1b[2K`.
- **`src/cli/formatError.ts`**: Formats domain errors (`MyPmError` subclasses) into user-friendly CLI error messages.

### `src/commands/` — CLI Command Handlers
- **`Command.ts`**, **`commands.ts`**, **`moreCommands.ts`**: Thin command classes (`init`, `install`, `uninstall`, `update`, `list`, `run`, `info`, `cache`) that call `PackageManager` methods and format results via `CliOutput`.
- **`render.ts`**: Shared output helpers (`formatBytes`, `renderFailures`).

### `src/core/` — Application Orchestration
- **`PackageManager.ts`**: Coordinates end-to-end workflows (`install`, `update`, `uninstall`, `list`, `run`, `info`, `cache`) without owning low-level I/O.
- **`installedTree.ts`**, **`prune.ts`**: Inspects `node_modules` and removes unneeded packages after resolution.
- **`packageSpec.ts`**: Parses package specifiers (e.g., `express`, `lodash@^4.17.21`).
- **`ScriptRunner.ts` / `NodeScriptRunner.ts` / `FakeScriptRunner.ts`**: Executes `package.json` scripts safely.

### `src/resolver/` & `src/graph/` — Dependency Resolution
- **`Resolver.ts`**: Resolves version ranges against registry metadata, handling transitive dependencies and version conflicts.
- **`DependencyGraph.ts`**: Models resolved packages (`PackageNode`) and their dependency edges.

### `src/flattener/` — Hoisting & Layout Planning
- **`Flattener.ts`**: Computes the physical `node_modules` directory layout (`LayoutPlan`), hoisting compatible versions to the top level and nesting conflicting versions where required.

### `src/installer/` — Atomic Materialization
- **`Installer.ts`**: Materializes a `DependencyGraph` + `LayoutPlan` onto disk:
  1. Checks `Cache` by integrity hash; on a miss, downloads via `Registry.downloadPackage` into a scratch directory (`.yonghee-tmp`) and stores it in `Cache`.
  2. Extracts tarballs via `TarExtractor` (`NodeTarExtractor` / `FakeTarExtractor`) into an adjacent temp directory, then atomically renames into place.
  3. Reports progress through `ProgressReporter` (`start`, `update`, `finish`).
  4. Isolates failures per entry so one failed package does not corrupt already-committed installs.

### `src/cache/` — Content-Addressable Cache
- **`Cache.ts` / `FileSystemCache.ts`**: Stores package tarballs keyed by their cryptographic integrity hash so identical package bytes are never downloaded or stored twice.

### `src/registry/` & `src/network/` — Registry & HTTP
- **`Registry.ts` / `NpmRegistry.ts` / `FakeRegistry.ts`**: Abstracts npm registry metadata queries and tarball downloads.
- **`npmResponseMapper.ts`**: Maps raw npm registry JSON into internal manifest/version structures.
- **`NetworkClient.ts` / `NodeNetworkClient.ts` / `FakeNetworkClient.ts`**: HTTP client abstraction with timeout support.
- **`ConcurrencyPool.ts`**: Bounds concurrent network operations.

### `src/lockfile/` — Deterministic Lockfiles (`yonghee-lock.json`)
- **`LockfileReader.ts`**, **`LockfileWriter.ts`**: Reads and writes `yonghee-lock.json` using deterministic `canonicalStringify`.
- **`generate.ts`**, **`manifestHash.ts`**: Generates lockfile entries and detects when `package.json` has diverged from the lockfile.
- Note: A partially failed install deliberately leaves the lockfile untouched so retries remain safe.

### `src/filesystem/` — Filesystem Abstraction
- **`FileSystem.ts`**: Interface for all file/directory operations (`readFile`, `atomicWrite`, `mkdir`, `rename`, `remove`, etc.).
- **`NodeFileSystem.ts`**: Real disk implementation.
- **`InMemoryFileSystem.ts`**: Fast in-memory implementation for unit/integration tests, verified against `conformance.test-suite.ts`.

### `src/security/` — Security Boundaries
- **`integrity.ts`**: Verifies downloaded tarball hashes against registry integrity metadata.
- **`tarPathSafety.ts`**: Protects tarball extraction against path-traversal (`../`) and symlink escape attacks.

### `src/logging/`, `src/config/`, `src/errors/`, `src/manifest/`, `src/semver/`
- **`logging/`**: `Logger` interface, `ConsoleLogger`, `FakeLogger`, and `ProgressReporter` / `NoopProgressReporter`.
- **`config/`**: `ConfigResolver` and environment variable parsing (`env.ts`).
- **`errors/`**: Typed error hierarchy rooted at `MyPmError`.
- **`manifest/`**: `ManifestReader` and package name validation (`packageName.ts`).
- **`semver/`**: Wrapper around `semver` for version matching and sorting.

---

## 5. Testing Strategy

Tests use Node.js's built-in test runner (`node --test dist/**/*.test.js`):
- **Unit tests** (`*.test.ts` alongside source files): Use `InMemoryFileSystem`, `FakeRegistry`, `FakeNetworkClient`, `FakeTarExtractor`, `FakeLogger`, and `FakeScriptRunner` for fast, deterministic execution.
- **E2E tests** (`src/e2e/cli.e2e.test.ts`): Spin up a local test registry (`src/e2e/localRegistry.ts`) to exercise the full CLI end-to-end.
- **Live registry tests** (`src/registry/NpmRegistry.live.test.ts`): Verify compatibility against the real npm registry.
