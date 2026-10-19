/**
 * The configuration surface yonghee cares about for v1.
 * See ARCHITECTURE.md §23. Every field is optional at each individual
 * layer — only the fully-merged {@link ResolvedConfig} is guaranteed to
 * have every field populated (with a default, if nothing else provided one).
 */
export interface ConfigValues {
  registry?: string;
  cacheDir?: string;
  concurrency?: number;
  timeout?: number;
  proxy?: string;
  strictSSL?: boolean;
  offline?: boolean;
  allowScripts?: boolean;
}

export type ConfigKey = keyof ConfigValues;

/** Where a given resolved config value ultimately came from. */
export type ConfigSource = 'flag' | 'env' | 'project' | 'user' | 'default';

/**
 * The five layers, highest precedence first — matches
 * ARCHITECTURE.md §23's ordering: CLI flags > env vars > project config >
 * user config > defaults.
 */
export const CONFIG_SOURCE_PRECEDENCE: readonly ConfigSource[] = [
  'flag',
  'env',
  'project',
  'user',
  'default',
];

export const DEFAULT_CONFIG: Required<ConfigValues> = {
  registry: 'https://registry.npmjs.org',
  cacheDir: '~/.yonghee',
  concurrency: 8,
  timeout: 30_000,
  proxy: '',
  strictSSL: true,
  offline: false,
  allowScripts: false,
};

/** A fully merged configuration — every field guaranteed present. */
export type ResolvedConfig = Required<ConfigValues>;

/** Per-field record of which layer supplied the winning value. Powers `yonghee config list`. */
export type ConfigProvenance = Record<ConfigKey, ConfigSource>;

export interface ConfigResolution {
  config: ResolvedConfig;
  provenance: ConfigProvenance;
}
