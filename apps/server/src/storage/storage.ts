import { randomBytes } from 'node:crypto';
import { createReadStream, type ReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

/** Keys look like "ab/ab12…ef.pdf": a two-character shard directory, random hex, safe extension. */
const KEY_PATTERN = /^[0-9a-f]{2}\/[0-9a-f]{32}(\.[a-z0-9]{1,8})?$/;

export class InvalidStorageKeyError extends Error {
  override name = 'InvalidStorageKeyError';
}

/**
 * Files on local disk under one root directory. Callers never build paths themselves: keys are
 * generated here and validated on every access, so user input can never reach the filesystem.
 */
export class FileStorage {
  constructor(private readonly root: string) {}

  async init(): Promise<void> {
    await fs.mkdir(this.root, { recursive: true, mode: 0o750 });
  }

  private pathFor(key: string): string {
    if (!KEY_PATTERN.test(key)) throw new InvalidStorageKeyError(`Invalid storage key: ${key}`);
    return path.join(this.root, key);
  }

  newKey(extension = ''): string {
    const ext = /^\.[a-z0-9]{1,8}$/.test(extension) ? extension : '';
    const id = randomBytes(16).toString('hex');
    return `${id.slice(0, 2)}/${id}${ext}`;
  }

  async put(key: string, data: Buffer): Promise<void> {
    const target = this.pathFor(key);
    await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o750 });
    // Write to a temp file and rename, so a crash never leaves a half-written file under the key.
    const temp = `${target}.${randomBytes(4).toString('hex')}.tmp`;
    await fs.writeFile(temp, data, { mode: 0o640, flag: 'wx' });
    await fs.rename(temp, target);
  }

  /** Store a new file and return its key. */
  async save(data: Buffer, extension = ''): Promise<string> {
    const key = this.newKey(extension);
    await this.put(key, data);
    return key;
  }

  read(key: string): Promise<Buffer> {
    return fs.readFile(this.pathFor(key));
  }

  stream(key: string): ReadStream {
    return createReadStream(this.pathFor(key));
  }

  async exists(key: string): Promise<boolean> {
    try {
      await fs.access(this.pathFor(key));
      return true;
    } catch {
      return false;
    }
  }

  /** Remove files; missing files are ignored. */
  async remove(...keys: (string | null | undefined)[]): Promise<void> {
    await Promise.all(
      keys
        .filter((k): k is string => Boolean(k))
        .map((k) => fs.rm(this.pathFor(k), { force: true })),
    );
  }
}
