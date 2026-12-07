// BlobStore on the local disk, for `bun run api` and the feed generator.
import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { assertSafeKey, contentTypeForKey, type BlobStore, type StoredObject, type WriteFile } from "./blob-store";
import { fileExists, writeFiles } from "./storage";

export class FsBlobStore implements BlobStore {
  constructor(private readonly dataDir: string) {}

  private resolveKey(key: string): string {
    assertSafeKey(key);
    const root = resolve(this.dataDir);
    const target = resolve(root, key);
    if (!target.startsWith(root + sep)) throw new Error(`Path '${key}' escapes the data directory.`);
    return target;
  }

  async listKeys(prefix: string): Promise<string[]> {
    const root = resolve(this.dataDir);
    const keys: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
        throw error;
      }
      for (const entry of entries) {
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) await walk(fullPath);
        else keys.push(relative(root, fullPath).split(sep).join("/"));
      }
    };
    await walk(join(root, prefix));
    return keys;
  }

  async readText(key: string): Promise<string | null> {
    try {
      return await readFile(this.resolveKey(key), "utf-8");
    } catch {
      return null;
    }
  }

  async readObject(key: string): Promise<StoredObject | null> {
    try {
      const data = await readFile(this.resolveKey(key));
      return { body: new Uint8Array(data), contentType: contentTypeForKey(key) };
    } catch {
      return null;
    }
  }

  exists(key: string): Promise<boolean> {
    return fileExists({ dataDir: this.dataDir }, key);
  }

  async writeFiles(files: WriteFile[]): Promise<void> {
    for (const file of files) assertSafeKey(file.path);
    await writeFiles({ dataDir: this.dataDir }, files);
  }
}
