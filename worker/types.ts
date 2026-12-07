// The small part of the Workers runtime API that the blog uses. Declared here
// so the Worker type-checks without the full @cloudflare/workers-types package.

export interface R2ObjectLike {
  key: string;
  httpMetadata?: { contentType?: string };
}

export interface R2ObjectBodyLike extends R2ObjectLike {
  body: ReadableStream;
  text(): Promise<string>;
}

export interface R2BucketLike {
  get(key: string): Promise<R2ObjectBodyLike | null>;
  head(key: string): Promise<R2ObjectLike | null>;
  put(
    key: string,
    value: string | Uint8Array,
    options?: { httpMetadata?: { contentType?: string } }
  ): Promise<unknown>;
  list(options: { prefix?: string; cursor?: string }): Promise<{
    objects: R2ObjectLike[];
    truncated: boolean;
    cursor?: string;
  }>;
}

export interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS: AssetsFetcher;
  POSTS: R2BucketLike;
  /** Secret: bearer token for POST /api/posts. */
  BLOG_API_TOKEN?: string;
  SITE_URL?: string;
}
