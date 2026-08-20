# yonghee

> An independent, npm-compatible package manager for the JavaScript/Node.js ecosystem — built from scratch in TypeScript.

**Status:** 🚧 Early development (Week 1 — foundations). Not yet usable.

---

## What is yonghee?

`yonghee` installs, resolves, caches, updates, and manages Node.js packages against the public npm registry, implementing its own dependency-resolution, caching, and installation logic rather than wrapping an existing tool.

It's being built as a learning/portfolio project focused on doing the hard parts properly:

- A real dependency resolver with **conflict handling and hoisting** (not just "install whatever version comes first")
- A **content-addressable cache** so identical package bytes are never downloaded or stored twice
- **Atomic, crash-safe installs** — a failed install never leaves a half-written `node_modules`
- Explicit **security handling** for tarball extraction (path-traversal protection) and lifecycle scripts (opt-in, not automatic)

## Planned commands

```
yonghee init
yonghee install
yonghee install <package>
yonghee install <package>@<version>
yonghee uninstall <package>
yonghee update
yonghee list
yonghee run <script>
yonghee info <package>
yonghee cache
yonghee --version
```

## Project status

Currently in **Phase 1: Foundations** — project scaffolding, error handling, logging, config, and the filesystem abstraction. Nothing is installable yet.

See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for the full system design (registry abstraction, resolver algorithm, graph model, lockfile format, cache design, security model, and more).

### Roadmap

Building full-time over 4 weeks:

| Week | Focus |
|---|---|
| 1 | Foundations — errors, logging, config, filesystem, manifest parsing, semver |
| 2 | Dependency graph + resolver (the algorithmic core) |
| 3 | Real npm registry, networking, cache, installer |
| 4 | Lockfile, CLI, all commands, tests, polish |

## Why "yonghee"?

Just a name — no relation to npm, pnpm, or Yarn other than solving the same problem independently.

## Tech stack

- **Runtime:** Node.js
- **Language:** TypeScript (strict mode)
- **Module system:** ES Modules
- **Semver handling:** [`semver`](https://github.com/npm/node-semver) (the same library npm uses)
- **Testing:** TBD (Node's built-in test runner, most likely)

## Development

```bash
git clone <this-repo>
cd yonghee
npm install
npm run build
npm run lint
```

(Actual CLI usage instructions will be added once `yonghee install` is functional.)

## Design principles

- Domain logic (resolver, graph, lockfile) never touches `node:fs`/`node:http` directly — everything goes through interfaces (`FileSystem`, `Registry`, `NetworkClient`) so components are swappable and testable in isolation.
- No god objects, no global mutable state, no business logic inside CLI commands.
- Lifecycle scripts (`preinstall`/`install`/`postinstall`) are treated as a real security surface, not run blindly by default.

## License

TBD

## Contributing

Not accepting contributions yet — still in early solo development.