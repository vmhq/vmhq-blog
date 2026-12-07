// Storage contract for the Posts API. Keys mirror the data layout:
// `posts/YYYY/mes/*.md` and `images/posts/<file>`. Two implementations:
// the local disk (api/fs-store.ts, Bun) and Cloudflare R2 (worker/r2-store.ts).
// No Node imports here: the Cloudflare Worker bundles this file.

export interface WriteTextFile {
  path: string;
  text: string;
}

export interface WriteBinaryFile {
  path: string;
  base64: string;
}

export type WriteFile = WriteTextFile | WriteBinaryFile;

export interface StoredObject {
  body: BodyInit;
  contentType?: string;
}

export interface BlobStore {
  /** Every key under `prefix` (e.g. "posts/"), at any depth. */
  listKeys(prefix: string): Promise<string[]>;
  /** The text of `key`, or null when it does not exist. */
  readText(key: string): Promise<string | null>;
  /** The bytes of `key`, or null when it does not exist. */
  readObject(key: string): Promise<StoredObject | null>;
  exists(key: string): Promise<boolean>;
  /** Writes every file, in order. Throws StorageError for a key outside the data layout. */
  writeFiles(files: WriteFile[]): Promise<void>;
}

export class StorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageError";
  }
}

/** Rejects keys that could escape the data layout (absolute paths, `..`, empty segments). */
export function assertSafeKey(key: string): void {
  const segments = key.split("/");
  if (!key || key.startsWith("/") || key.includes("\\") || segments.some((s) => s === "" || s === "." || s === "..")) {
    throw new StorageError(`Path '${key}' escapes the data directory.`);
  }
}

const CONTENT_TYPES: Record<string, string> = {
  md: "text/markdown; charset=utf-8",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
};

/** Content type for a key, by extension; undefined when unknown. */
export function contentTypeForKey(key: string): string | undefined {
  const dot = key.lastIndexOf(".");
  return dot === -1 ? undefined : CONTENT_TYPES[key.slice(dot + 1).toLowerCase()];
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
