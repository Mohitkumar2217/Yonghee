import * as path from 'node:path';

import type { Cache } from '../cache/index.js';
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
import type { Logger } from '../logging/index.js';
import { ManifestReader, isValidPackageName } from '../manifest/index.js';
import type { PackageManifest } from '../manifest/index.js';
import type { Registry } from '../registry/index.js';
import { Resolver } from '../resolver/index.js';
import { maxSatisfying } from '../semver/index.js';
import { parsePackageSpec } from './packageSpec.js';

export interface PackageManagerDeps {
  fileSystem: FileSystem;
  registry: Registry;
  cache: Cache;
  installer: Installer;
  logger: Logger;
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
  /** What happened to the lockfile. "skipped" means the install had failures, so it was left untouched. */
  lockfile: 'created' | 'updated' | 'unchanged' | 'skipped';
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
    const { fileSystem, registry, installer, logger } = this.deps;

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

    logger.debug('resolving dependencies');
    const graph = await new Resolver(registry, logger).resolve(manifest);

    // Resolution succeeded, so every added package is real and
    // installable. Only now is package.json modified — a typo'd package
    // name or an impossible range never touches it.
    if (added.length > 0) {
      await fileSystem.atomicWrite(this.manifestPath, `${JSON.stringify(manifest.raw, null, 2)}\n`);
    }

    const plan = new Flattener().flatten(graph);
    logger.debug('installing packages', { entries: plan.entries.length });
    const installResult = await installer.apply(graph, plan, {
      projectRoot: this.deps.projectRoot,
    });

    let lockfileOutcome: InstallSummary['lockfile'] = 'skipped';
    if (installResult.failed.length === 0) {
      const existing = await new LockfileReader(fileSystem).read(this.lockfilePath);
      const { lockfile } = reconcileLockfile(existing, graph, manifest);
      if (!existing) {
        lockfileOutcome = 'created';
      } else {
        lockfileOutcome =
          canonicalStringify(existing) === canonicalStringify(lockfile) ? 'unchanged' : 'updated';
      }
      if (lockfileOutcome !== 'unchanged') {
        await new LockfileWriter(fileSystem).write(this.lockfilePath, lockfile);
      }
    }

    return {
      packageCount: graph.nodeCount,
      installedCount: installResult.installedCount,
      failed: installResult.failed,
      added,
      lockfile: lockfileOutcome,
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
