export interface FileSystem {
  exists(path: string): Promise<boolean>;

  readFile(path: string): Promise<Buffer>;

  writeFile(path: string, data: Buffer | string): Promise<void>;

  mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;

  remove(path: string, options?: { recursive?: boolean }): Promise<void>;

  rename(from: string, to: string): Promise<void>;

  copy(from: string, to: string): Promise<void>;
 
  atomicWrite(path: string, data: Buffer | string): Promise<void>;
 
  readdir(path: string): Promise<string[]>;

  /** Returns file size in bytes and mtime, or null if the path doesn't exist. */
  stat(path: string): Promise<{ size: number; mtimeMs: number; isDirectory: boolean } | null>;
}
