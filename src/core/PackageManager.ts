import * as path from 'node:path';

import type { Cache, CacheStats } from '../cache/index.js';
import { ManifestError, VersionResolutionError } from '../errors/index.js';
import type { FileSystem } from '../filesystem/index.js';
import { Flattener } from '../flattener/index.js';
import type { Installer, InstallFailure } from '../installer/index.js';
import {
  LockfileReader,
  LockfileWriter,
  canonicalStringify,
  reconcileLockfile,
} from '../lockfile/index.js';
import type { LockfileData } from '../lockfile/index.js';
import type { Logger } from '../logging/index.js';
import { ManifestReader, isValidPackageName } from '../manifest/index.js';
import type { PackageManifest } from '../manifest/index.js';
import type { Registry } from '../registry/index.js';
import { Resolver } from '../resolver/index.js';
import { maxSatisfying, sortAscending } from '../semver/index.js';
import { buildInstalledTree } from './installedTree.js';
import type { InstalledTree } from './installedTree.js';
import { parsePackageSpec } from './packageSpec.js';
import { pruneNodeModules } from './prune.js';
import type { ScriptRunner } from './ScriptRunner.js';
import { quoteShellArg } from './shellQuote.js';

export interface PackageManagerDeps {
  fileSystem: FileSystem;
  registry: Registry;
  cache: Cache;
  installer: Installer;
  logger: Logger;
  scriptRunner: ScriptRunner;
  /** Process environment, injected so domain code never reads `process.env` itself. */
  env: Readonly<Record<string, string | undefined>>;
  /** Absolute path of the project directory (where package.json lives). */
  projectRoot: string;
}

export interface InstallOptions {
  /** Package specs to add (e.g. "express", "lodash@^4"). Empty/omitted = install from package.json. */
  packages?: readonly string[];
  /** Save added packages under devDependencies instead of dependencies. */
  saveDev?: boolean;
}

export interface AddedPackage {
  name: string;
  range: string;
  dev: boolean;
}

export interface InstallSummary {
  /** Distinct resolved package versions. */
  packageCount: number;
  /** Physical copies written (a version nested in several places counts per place). */
  installedCount: number;
  failed: readonly InstallFailure[];
  added: readonly AddedPackage[];
  /** Relative paths removed from node_modules because nothing needs them any more. */
  pruned: readonly string[];
  /** What happened to the lockfile. "skipped" means the install had failures, so it was left untouched. */
  lockfile: 'created' | 'updated' | 'unchanged' | 'skipped';
}

/** One package name whose resolved version set differs between two lockfiles. */
export interface VersionChange {
  name: string;
  /** Empty when the package is newly added. */
  from: string[];
  /** Empty when the package was removed. */
  to: string[];
}

export interface UpdateSummary extends InstallSummary {
  changes: VersionChange[];
}

export interface UninstallSummary extends InstallSummary {
  /** The direct dependencies that were removed from package.json. */
  removed: string[];
}

export interface InfoResult {
  name: string;
  version: string;
  description: string | undefined;
  license: string | undefined;
  dependencies: Readonly<Record<string, string>>;
  optionalDependencies: Readonly<Record<string, string>>;
  peerDependencies: Readonly<Record<string, string>>;
  tarball: string;
  integrity: string;
  distTags: Readonly<Record<string, string>>;
  versionCount: number;
  /** Newest few published versions, oldest first. */
  recentVersions: string[];
}

const MANIFEST_FILE = 'package.json';
const LOCKFILE_FILE = 'yonghee-lock.json';

function defaultProjectName(projectRoot: string): string {
  const sanitized = path
    .basename(projectRoot)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[._-]+/, '')
    .replace(/-+$/, '');
  return isValidPackageName(sanitized) ? sanitized : 'my-project';
}

/** Package name from a lockfile key like "name@1.2.3" or "@scope/name@1.2.3". */
function nameFromKey(key: string): string {
  return key.slice(0, key.lastIndexOf('@'));
}

function versionsByName(lockfile: LockfileData | null): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  if (!lockfile) return result;
  for (const [key, entry] of Object.entries(lockfile.packages)) {
    const name = nameFromKey(key);
    const set = result.get(name) ?? new Set<string>();
    set.add(entry.version);
    result.set(name, set);
  }
  return result;
}

/** Which package names resolve to a different set of versions between two lockfiles. */
export function diffLockfiles(
  previous: LockfileData | null,
  current: LockfileData,
): VersionChange[] {
  const before = versionsByName(previous);
  const after = versionsByName(current);
  const changes: VersionChange[] = [];

  for (const name of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const from = [...(before.get(name) ?? [])].sort();
    const to = [...(after.get(name) ?? [])].sort();
    if (from.join(',') !== to.join(',')) changes.push({ name, from, to });
  }
  return changes;
}

/**
 * Application service behind the CLI commands (ARCHITECTURE.md §1/§12).
 * Holds the install pipeline: manifest -> resolve -> flatten -> install
 * -> lockfile. Contains no argument parsing or output formatting; the
 * CLI layer calls in and renders the returned summary.
 */
export class PackageManager {
  public constructor(private readonly deps: PackageManagerDeps) {}

  private get manifestPath(): string {
    return path.join(this.deps.projectRoot, MANIFEST_FILE);
  }

  private get lockfilePath(): string {
    return path.join(this.deps.projectRoot, LOCKFILE_FILE);
  }

  /** Creates a minimal package.json. Refuses to overwrite an existing one. */
  public async init(options: { name?: string } = {}): Promise<{ path: string; name: string }> {
    const { fileSystem, projectRoot } = this.deps;
    if (await fileSystem.exists(this.manifestPath)) {
      throw new ManifestError(`already exists in ${projectRoot}`);
    }

    const name = options.name ?? defaultProjectName(projectRoot);
    if (!isValidPackageName(name)) {
      throw new ManifestError(`"${name}" is not a valid package name`, 'name');
    }

    const raw = { name, version: '1.0.0', dependencies: {} };
    await fileSystem.atomicWrite(this.manifestPath, `${JSON.stringify(raw, null, 2)}\n`);
    return { path: this.manifestPath, name };
  }

  public async install(options: InstallOptions = {}): Promise<InstallSummary> {
    let manifest = await this.readManifest();
    const added: AddedPackage[] = [];

    if (options.packages && options.packages.length > 0) {
      const result = await this.withAddedPackages(
        manifest,
        options.packages,
        options.saveDev ?? false,
      );
      manifest = result.manifest;
      added.push(...result.added);
    }

    const { summary } = await this.sync(manifest, { persistManifest: added.length > 0, added });
    return summary;
  }

  /**
   * Re-resolves everything against the registry and reports which
   * resolved versions changed. Ranges in package.json are not modified.
   *
   * Because resolution does not yet consume the lockfile (see
   * `reconcileLockfile`), every install already picks the newest
   * in-range versions; `update` is the same pipeline plus the report of
   * what moved.
   */
  public async update(): Promise<UpdateSummary> {
    const manifest = await this.readManifest();
    const { summary, previous, current } = await this.sync(manifest, {
      persistManifest: false,
      added: [],
    });
    return { ...summary, changes: current ? diffLockfiles(previous, current) : [] };
  }

  /** Removes direct dependencies from package.json and prunes whatever is no longer needed. */
  public async uninstall(names: readonly string[]): Promise<UninstallSummary> {
    const manifest = await this.readManifest();
    const targets = names.map((name) => parsePackageSpec(name).name);
    const fields = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;

    const raw: Record<string, unknown> = { ...manifest.raw };
    const removed: string[] = [];
    for (const target of targets) {
      let found = false;
      for (const field of fields) {
        const current = raw[field];
        if (typeof current === 'object' && current !== null && target in current) {
          const { [target]: _dropped, ...rest } = current as Record<string, unknown>;
          raw[field] = rest;
          found = true;
        }
      }
      if (!found) {
        throw new ManifestError(
          `"${target}" is not listed in dependencies, devDependencies or optionalDependencies`,
        );
      }
      removed.push(target);
    }

    const updated = new ManifestReader().validate(raw, this.manifestPath);
    const { summary } = await this.sync(updated, { persistManifest: true, added: [] });
    return { ...summary, removed };
  }

  /** The installed dependency tree as it exists on disk. `depth` 0 = direct dependencies only. */
  public async list(options: { depth?: number } = {}): Promise<InstalledTree> {
    const manifest = await this.readManifest();
    return buildInstalledTree(
      this.deps.fileSystem,
      this.deps.projectRoot,
      manifest,
      options.depth ?? 0,
    );
  }

  /**
   * Runs a script from package.json's "scripts" through the shell, with
   * node_modules/.bin prepended to PATH. Returns the script's exit code.
   *
   * Note: yonghee does not create node_modules/.bin links yet, so
   * scripts that call a dependency's command-line tool by name will not
   * find it; scripts that run `node ...` or system commands work.
   */
  public async runScript(name: string, args: readonly string[] = []): Promise<number> {
    const manifest = await this.readManifest();
    const script = manifest.scripts[name];
    if (script === undefined) {
      const available = Object.keys(manifest.scripts);
      throw new ManifestError(
        available.length > 0
          ? `script "${name}" not found (available: ${available.join(', ')})`
          : `script "${name}" not found (package.json defines no scripts)`,
      );
    }

    const command = args.length > 0 ? `${script} ${args.map(quoteShellArg).join(' ')}` : script;

    const env: Record<string, string | undefined> = { ...this.deps.env };
    const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
    const binDirectory = path.join(this.deps.projectRoot, 'node_modules', '.bin');
    const existingPath = env[pathKey];
    env[pathKey] = existingPath ? `${binDirectory}${path.delimiter}${existingPath}` : binDirectory;

    return this.deps.scriptRunner.run(command, { cwd: this.deps.projectRoot, env });
  }

  /** Registry details for `name` or `name@range` (default: latest). Does not touch the project. */
  public async info(spec: string): Promise<InfoResult> {
    const { name, range } = parsePackageSpec(spec);
    const metadata = await this.deps.registry.getPackageMetadata(name);
    const versions = Object.keys(metadata.versions);

    const chosen =
      range === undefined
        ? (metadata.distTags['latest'] ?? maxSatisfying(versions, '*'))
        : maxSatisfying(versions, range);
    const details = chosen !== null && chosen !== undefined ? metadata.versions[chosen] : undefined;
    if (!chosen || !details) throw new VersionResolutionError(name, range ?? 'latest', versions);

    return {
      name,
      version: chosen,
      description: details.description,
      license: details.license,
      dependencies: details.dependencies ?? {},
      optionalDependencies: details.optionalDependencies ?? {},
      peerDependencies: details.peerDependencies ?? {},
      tarball: details.dist.tarball,
      integrity: details.dist.integrity,
      distTags: metadata.distTags,
      versionCount: versions.length,
      recentVersions: sortAscending(versions).slice(-5),
    };
  }

  public cacheStats(): Promise<CacheStats> {
    return this.deps.cache.stats();
  }

  /** Empties the cache and returns what it held beforehand. */
  public async cacheClear(): Promise<CacheStats> {
    const before = await this.deps.cache.stats();
    await this.deps.cache.clear();
    return before;
  }

  /**
   * The shared pipeline behind install/update/uninstall:
   * resolve -> (persist package.json) -> flatten -> install -> prune ->
   * lockfile. The lockfile and pruning only happen when every package
   * installed, so a partial failure never rewrites state.
   */
  private async sync(
    manifest: PackageManifest,
    options: { persistManifest: boolean; added: AddedPackage[] },
  ): Promise<{
    summary: InstallSummary;
    previous: LockfileData | null;
    current: LockfileData | null;
  }> {
    const { fileSystem, registry, installer, logger, projectRoot } = this.deps;

    // Read first so a corrupt lockfile fails before any work is done.
    const previous = await new LockfileReader(fileSystem).read(this.lockfilePath);

    logger.debug('resolving dependencies');
    const graph = await new Resolver(registry, logger).resolve(manifest);

    // Resolution succeeded, so every change is real and installable.
    // Only now is package.json modified — a typo'd package name or an
    // impossible range never touches it.
    if (options.persistManifest) {
      await fileSystem.atomicWrite(this.manifestPath, `${JSON.stringify(manifest.raw, null, 2)}\n`);
    }

    const plan = new Flattener().flatten(graph);
    logger.debug('installing packages', { entries: plan.entries.length });
    const installResult = await installer.apply(graph, plan, { projectRoot });

    let pruned: string[] = [];
    let lockfileOutcome: InstallSummary['lockfile'] = 'skipped';
    let current: LockfileData | null = null;

    if (installResult.failed.length === 0) {
      pruned = await pruneNodeModules(
        fileSystem,
        projectRoot,
        new Set(plan.entries.map((e) => e.targetPath)),
      );

      const { lockfile } = reconcileLockfile(previous, graph, manifest);
      current = lockfile;
      lockfileOutcome = !previous
        ? 'created'
        : canonicalStringify(previous) === canonicalStringify(lockfile)
          ? 'unchanged'
          : 'updated';
      if (lockfileOutcome !== 'unchanged') {
        await new LockfileWriter(fileSystem).write(this.lockfilePath, lockfile);
      }
    }

    return {
      summary: {
        packageCount: graph.nodeCount,
        installedCount: installResult.installedCount,
        failed: installResult.failed,
        added: options.added,
        pruned,
        lockfile: lockfileOutcome,
      },
      previous,
      current,
    };
  }

  private async readManifest(): Promise<PackageManifest> {
    const { fileSystem } = this.deps;
    if (!(await fileSystem.exists(this.manifestPath))) {
      throw new ManifestError(`not found in ${this.deps.projectRoot} (run "yonghee init" first)`);
    }
    const text = (await fileSystem.readFile(this.manifestPath)).toString('utf8');
    return new ManifestReader().parse(text, this.manifestPath);
  }

  /**
   * Returns a manifest with the requested packages added, without
   * touching disk. A bare name saves `^<latest>`; an explicit range is
   * saved as given. Unknown packages and unsatisfiable ranges fail here.
   */
  private async withAddedPackages(
    manifest: PackageManifest,
    specs: readonly string[],
    dev: boolean,
  ): Promise<{ manifest: PackageManifest; added: AddedPackage[] }> {
    const field = dev ? 'devDependencies' : 'dependencies';
    const existing = manifest.raw[field];
    const updated: Record<string, string> =
      typeof existing === 'object' && existing !== null
        ? { ...(existing as Record<string, string>) }
        : {};
    const added: AddedPackage[] = [];

    for (const spec of specs) {
      const { name, range } = parsePackageSpec(spec);
      const metadata = await this.deps.registry.getPackageMetadata(name);
      const versions = Object.keys(metadata.versions);

      let savedRange: string;
      if (range === undefined) {
        const latest = metadata.distTags['latest'] ?? maxSatisfying(versions, '*');
        if (!latest) throw new VersionResolutionError(name, 'latest', versions);
        savedRange = `^${latest}`;
      } else {
        if (!maxSatisfying(versions, range))
          throw new VersionResolutionError(name, range, versions);
        savedRange = range;
      }

      updated[name] = savedRange;
      added.push({ name, range: savedRange, dev });
    }

    const sorted = Object.fromEntries(
      Object.entries(updated).sort(([a], [b]) => a.localeCompare(b)),
    );
    const raw = { ...manifest.raw, [field]: sorted };
    return { manifest: new ManifestReader().validate(raw, this.manifestPath), added };
  }
}
