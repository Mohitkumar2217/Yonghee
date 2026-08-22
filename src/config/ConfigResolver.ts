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
 
function assignField<K extends ConfigKey>(
  target: ResolvedConfig,
  key: K,
  value: NonNullable<ConfigValues[K]>,
): void { 
  target[key] = value as ResolvedConfig[K];
}

export interface ConfigLayers { 
  flag?: ConfigValues; 
  env?: ConfigValues; 
  project?: ConfigValues; 
  user?: ConfigValues;
}
 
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
