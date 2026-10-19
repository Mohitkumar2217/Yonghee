import { ConfigError } from '../errors/index.js';
import type {
  ConfigKey,
  ConfigProvenance,
  ConfigResolution,
  ConfigSource,
  ConfigValues,
  ResolvedConfig,
} from './types.js';
import { CONFIG_SOURCE_PRECEDENCE, DEFAULT_CONFIG } from './types.js';

const ALL_KEYS = Object.keys(DEFAULT_CONFIG) as ConfigKey[];

/**
 * Assigns a single field on `target`, keeping the key and value type
 * correlated via a generic parameter. A plain `target[key] = value`
 * inside a loop over a union-typed `key` doesn't type-check (TypeScript
 * can't prove the value matches whichever specific key was picked at
 * runtime), so this narrow, well-contained generic function is the
 * type-safe alternative to reaching for `any`.
 */
function assignField<K extends ConfigKey>(
  target: ResolvedConfig,
  key: K,
  value: NonNullable<ConfigValues[K]>,
): void {
  // TypeScript can't prove `value`'s type is correlated with `key` inside
  // a generic function body (a known limitation, not a real unsoundness
  // here — callers of assignField are fully type-checked). The cast is
  // intentionally contained to this single line.
  target[key] = value as ResolvedConfig[K];
}

export interface ConfigLayers {
  /** Parsed CLI flags for this invocation, e.g. { registry: '...' } from `--registry`. */
  flag?: ConfigValues;
  /** Parsed from MYPM_* / YONGHEE_* environment variables. */
  env?: ConfigValues;
  /** Parsed from the "yonghee" field of package.json, or a project-local .yongheerc. */
  project?: ConfigValues;
  /** Parsed from ~/.yongheerc. */
  user?: ConfigValues;
}

/**
 * Merges the five configuration layers (see ARCHITECTURE.md §23) into one
 * immutable {@link ResolvedConfig}, computed once per CLI invocation and
 * passed down via dependency injection — no module reads env vars or
 * config files independently.
 *
 * Precedence, highest to lowest: flag > env > project > user > default.
 */
export class ConfigResolver {
  public resolve(layers: ConfigLayers): ConfigResolution {
    const bySource: Record<Exclude<ConfigSource, 'default'>, ConfigValues> = {
      flag: layers.flag ?? {},
      env: layers.env ?? {},
      project: layers.project ?? {},
      user: layers.user ?? {},
    };

    const config = { ...DEFAULT_CONFIG } as ResolvedConfig;
    const provenance = {} as ConfigProvenance;

    for (const key of ALL_KEYS) {
      let resolvedSource: ConfigSource = 'default';

      for (const source of CONFIG_SOURCE_PRECEDENCE) {
        if (source === 'default') continue;
        const layerValue = bySource[source][key];
        if (layerValue !== undefined) {
          assignField(config, key, layerValue);
          resolvedSource = source;
          break;
        }
      }

      provenance[key] = resolvedSource;
    }

    this.validate(config);

    return { config, provenance: Object.freeze(provenance) };
  }

  private validate(config: ResolvedConfig): void {
    if (config.concurrency <= 0 || !Number.isInteger(config.concurrency)) {
      throw new ConfigError(
        `"concurrency" must be a positive integer, got ${config.concurrency}`,
        'concurrency',
      );
    }

    if (config.timeout <= 0) {
      throw new ConfigError(
        `"timeout" must be a positive number of milliseconds, got ${config.timeout}`,
        'timeout',
      );
    }

    try {
      const url = new URL(config.registry);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new ConfigError(
          `"registry" must use http or https, got "${url.protocol}"`,
          'registry',
        );
      }
    } catch (cause) {
      if (cause instanceof ConfigError) throw cause;
      throw new ConfigError(`"registry" is not a valid URL: "${config.registry}"`, 'registry');
    }

    if (config.proxy) {
      try {
        new URL(config.proxy);
      } catch {
        throw new ConfigError(`"proxy" is not a valid URL: "${config.proxy}"`, 'proxy');
      }
    }
  }
}
