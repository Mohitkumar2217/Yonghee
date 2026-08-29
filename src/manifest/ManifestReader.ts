import { ManifestError } from '../errors/index.js';
import { isValidRange, isValidVersion } from '../semver/index.js';
import { isValidPackageName } from './packageName.js';
import { DEPENDENCY_FIELD_NAMES } from './types.js';
import type { DependencyFieldName, PackageManifest } from './types.js';

/**
 * Parses and validates package.json content into a typed
 * {@link PackageManifest}. See ARCHITECTURE.md §13.
 *
 * This class does no file I/O itself — callers read the raw text via the
 * `FileSystem` abstraction and pass it in, keeping this module a pure
 * function of its input (easy to unit test, no fake filesystem required).
 */
export class ManifestReader {
  /**
   * @param source A human-readable label for error messages (e.g. the
   *   file path), not used for any logic — just makes ManifestError
   *   messages actionable.
   */
  public parse(json: string, source = 'package.json'): PackageManifest {
    let raw: unknown;
    try {
      raw = JSON.parse(json);
    } catch (cause) {
      throw new ManifestError(
        `could not parse ${source} as JSON: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }

    return this.validate(raw, source);
  }

  public validate(raw: unknown, source = 'package.json'): PackageManifest {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new ManifestError(`${source} must be a JSON object`);
    }

    const obj = raw as Record<string, unknown>;

    const name = this.requireString(obj, 'name', source);
    if (!isValidPackageName(name)) {
      throw new ManifestError(
        `"${name}" is not a valid package name (must be lowercase, 1-214 chars, optionally scoped as @scope/name)`,
        'name',
      );
    }

    const version = this.requireString(obj, 'version', source);
    // Delegate version-format validity to the semver wrapper rather than
    // re-implementing version syntax rules here.
    if (!isValidVersion(version)) {
      throw new ManifestError(`"${version}" is not a valid semver version`, 'version');
    }

    const depFields = DEPENDENCY_FIELD_NAMES.reduce(
      (acc, field) => {
        acc[field] = this.parseDependencyField(obj, field);
        return acc;
      },
      {} as Record<DependencyFieldName, Readonly<Record<string, string>>>,
    );
    const scripts = this.parseScripts(obj);

    return {
      name,
      version,
      dependencies: depFields.dependencies,
      devDependencies: depFields.devDependencies,
      optionalDependencies: depFields.optionalDependencies,
      peerDependencies: depFields.peerDependencies,
      scripts,
      raw: Object.freeze({ ...obj }),
    };
  }

  private requireString(obj: Record<string, unknown>, field: string, source: string): string {
    const value = obj[field];
    if (typeof value !== 'string' || value.length === 0) {
      throw new ManifestError(`missing or invalid required field in ${source}`, field);
    }
    return value;
  }

  private parseDependencyField(
    obj: Record<string, unknown>,
    field: DependencyFieldName,
  ): Readonly<Record<string, string>> {
    const value = obj[field];
    if (value === undefined) return Object.freeze({});

    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new ManifestError(
        `"${field}" must be an object mapping package names to ranges`,
        field,
      );
    }

    const entries = value as Record<string, unknown>;
    const result: Record<string, string> = {};

    for (const [depName, depRange] of Object.entries(entries)) {
      if (!isValidPackageName(depName)) {
        throw new ManifestError(`"${field}" contains an invalid package name: "${depName}"`, field);
      }
      if (typeof depRange !== 'string') {
        throw new ManifestError(`"${field}.${depName}" must be a string version range`, field);
      }
      // "workspace:*" and git/tarball URL specifiers are legitimate in the
      // real npm ecosystem but out of scope for v1 (see ARCHITECTURE.md
      // §17 — workspaces are deferred). For now we require a real semver
      // range so the resolver never has to guess what an unrecognized
      // specifier means.
      if (!isValidRange(depRange)) {
        throw new ManifestError(
          `"${field}.${depName}" has an invalid semver range: "${depRange}" ` +
            `(git/tarball/workspace specifiers are not yet supported)`,
          field,
        );
      }
      result[depName] = depRange;
    }

    return Object.freeze(result);
  }

  private parseScripts(obj: Record<string, unknown>): Readonly<Record<string, string>> {
    const value = obj['scripts'];
    if (value === undefined) return Object.freeze({});

    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new ManifestError(`"scripts" must be an object mapping script names to commands`);
    }

    const entries = value as Record<string, unknown>;
    const result: Record<string, string> = {};

    for (const [scriptName, command] of Object.entries(entries)) {
      if (typeof command !== 'string') {
        throw new ManifestError(`"scripts.${scriptName}" must be a string command`, 'scripts');
      }
      result[scriptName] = command;
    }

    return Object.freeze(result);
  }
}
