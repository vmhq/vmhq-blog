// BlobStore on Cloudflare R2. Keys are the same as on disk:
// `posts/YYYY/mes/*.md` and `images/posts/<file>`.
import {
  assertSafeKey,
  base64ToBytes,
  contentTypeForKey,
  type BlobStore,
  type StoredObject,
  type WriteFile,
} from "../api/blob-store";
import type { R2BucketLike } from "./types";

export class R2BlobStore implements BlobStore {
  constructor(private readonly bucket: R2BucketLike) {}

  async listKeys(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.bucket.list({ prefix, cursor });
      for (const object of page.objects) keys.push(object.key);
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return keys;
  }

  async readText(key: string): Promise<string | null> {
    assertSafeKey(key);
    const object = await this.bucket.get(key);
    return object ? object.text() : null;
  }

  async readObject(key: string): Promise<StoredObject | null> {
    assertSafeKey(key);
    const object = await this.bucket.get(key);
    if (!object) return null;
    return { body: object.body, contentType: object.httpMetadata?.contentType ?? contentTypeForKey(key) };
  }

  async exists(key: string): Promise<boolean> {
    assertSafeKey(key);
    return (await this.bucket.head(key)) !== null;
  }

  async writeFiles(files: WriteFile[]): Promise<void> {
    for (const file of files) assertSafeKey(file.path);
    for (const file of files) {
      const contentType = contentTypeForKey(file.path);
      const data = "text" in file ? file.text : base64ToBytes(file.base64);
      await this.bucket.put(file.path, data, contentType ? { httpMetadata: { contentType } } : undefined);
    }
  }
}
