 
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
 
export type ConfigSource = 'flag' | 'env' | 'project' | 'user' | 'default';
 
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
 
export type ResolvedConfig = Required<ConfigValues>; 
export type ConfigProvenance = Record<ConfigKey, ConfigSource>;

export interface ConfigResolution {
  config: ResolvedConfig;
  provenance: ConfigProvenance;
}
