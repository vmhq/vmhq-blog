// @vitest-environment node
// Node, not jsdom: jsdom replaces File, so multipart image parts would not be File instances.
import { beforeEach, describe, expect, it } from "vitest";
import worker from "./index";
import type { AssetsFetcher, R2BucketLike, R2ObjectBodyLike, WorkerEnv } from "./types";

class MemoryBucket implements R2BucketLike {
  readonly objects = new Map<string, { data: Uint8Array; contentType?: string }>();

  async get(key: string): Promise<R2ObjectBodyLike | null> {
    const entry = this.objects.get(key);
    if (!entry) return null;
    return {
      key,
      httpMetadata: { contentType: entry.contentType },
      body: new Response(entry.data).body as ReadableStream,
      text: async () => new TextDecoder().decode(entry.data),
    };
  }

  async head(key: string) {
    return this.objects.has(key) ? { key } : null;
  }

  async put(key: string, value: string | Uint8Array, options?: { httpMetadata?: { contentType?: string } }) {
    const data = typeof value === "string" ? new TextEncoder().encode(value) : value;
    this.objects.set(key, { data, contentType: options?.httpMetadata?.contentType });
    return {};
  }

  async list({ prefix = "", cursor }: { prefix?: string; cursor?: string }) {
    // Pages of two, to exercise the cursor.
    const keys = [...this.objects.keys()].filter((key) => key.startsWith(prefix)).sort();
    const start = cursor ? Number(cursor) : 0;
    const page = keys.slice(start, start + 2);
    const truncated = start + 2 < keys.length;
    return { objects: page.map((key) => ({ key })), truncated, cursor: truncated ? String(start + 2) : undefined };
  }
}

const ASSETS: Record<string, { body: string; type: string }> = {
  "/index.html": { body: "<!doctype html><div id=root></div>", type: "text/html" },
  "/assets/app.js": { body: "console.log(1)", type: "text/javascript" },
  "/favicon.svg": { body: "<svg/>", type: "image/svg+xml" },
};

const assets: AssetsFetcher = {
  async fetch(request: Request) {
    const asset = ASSETS[new URL(request.url).pathname];
    if (!asset) return new Response("Not Found", { status: 404 });
    return new Response(asset.body, { headers: { "Content-Type": asset.type } });
  },
};

let bucket: MemoryBucket;
let env: WorkerEnv;

beforeEach(() => {
  bucket = new MemoryBucket();
  env = { ASSETS: assets, POSTS: bucket, BLOG_API_TOKEN: "secret-token", SITE_URL: "https://blog.example" };
});

function call(path: string, init?: RequestInit, host = "blog.example") {
  return worker.fetch(new Request(`https://${host}${path}`, init), env);
}

function post(slug: string, date: string, body = "Cuerpo") {
  return `---\ntitle: ${slug}\nslug: ${slug}\ndate: ${date}\n---\n${body}\n`;
}

describe("static assets", () => {
  it("serves files from the build, with a year of cache for static files", async () => {
    const res = await call("/assets/app.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
  });

  it("falls back to index.html for client routes", async () => {
    for (const path of ["/", "/about", "/post/algo"]) {
      const res = await call(path);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('id=root');
    }
  });

  it("returns 404 for a missing static file instead of index.html", async () => {
    const res = await call("/assets/missing.js");
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("redirects www to the canonical host", async () => {
    const res = await call("/post/a?x=1", undefined, "www.example");
    expect(res.status).toBe(301);
    expect(res.headers.get("Location")).toBe("https://blog.example/post/a?x=1");
  });
});

describe("Posts API on R2", () => {
  it("lists posts from R2 newest first, across list pages", async () => {
    await bucket.put("posts/2026/enero/a_01_01.md", post("a", "2026-01-01"));
    await bucket.put("posts/2026/febrero/b_01_02.md", post("b", "2026-02-01"));
    await bucket.put("posts/2026/marzo/c_01_03.md", post("c", "2026-03-01"));
    await bucket.put("images/posts/x.png", new Uint8Array([1]));

    const res = await call("/api/posts");
    expect(res.status).toBe(200);
    const posts = await res.json();
    expect(posts.map((p: { slug: string }) => p.slug)).toEqual(["c", "b", "a"]);
  });

  it("refuses to publish without the token and with a wrong one", async () => {
    const form = new FormData();
    form.set("title", "Hola");
    form.set("content", "Mundo");
    expect((await call("/api/posts", { method: "POST", body: form })).status).toBe(401);
    const wrong = await call("/api/posts", { method: "POST", body: form, headers: { Authorization: "Bearer nope" } });
    expect(wrong.status).toBe(401);
  });

  it("publishes a post with images to R2 and serves it right away", async () => {
    const form = new FormData();
    form.set("title", "Mi Post");
    form.set("content", "![img](/images/posts/mi-post-foto.png)");
    form.set("slug", "mi-post");
    form.set("date", "2026-05-10");
    form.append("images", new File([new Uint8Array([137, 80, 78, 71])], "Foto.PNG", { type: "image/png" }));

    const res = await call("/api/posts", {
      method: "POST",
      body: form,
      headers: { Authorization: "Bearer secret-token" },
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.post_path).toBe("posts/2026/mayo/mi_post_10_05.md");
    expect(body.url).toBe("https://blog.example/post/mi-post");
    expect(bucket.objects.get("posts/2026/mayo/mi_post_10_05.md")?.contentType).toBe("text/markdown; charset=utf-8");

    const image = await call("/images/posts/mi-post-foto.png");
    expect(image.status).toBe(200);
    expect(image.headers.get("Content-Type")).toBe("image/png");
    expect(image.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71]));

    const again = await call("/api/posts", {
      method: "POST",
      body: form,
      headers: { Authorization: "Bearer secret-token" },
    });
    expect(again.status).toBe(409);
  });

  it("enforces 10 images per post and 5 MB per image", async () => {
    const tooMany = new FormData();
    tooMany.set("title", "T");
    tooMany.set("content", "C");
    for (let i = 0; i < 11; i++) tooMany.append("images", new File([new Uint8Array([1])], `i${i}.png`));
    const many = await call("/api/posts", { method: "POST", body: tooMany, headers: { Authorization: "Bearer secret-token" } });
    expect(many.status).toBe(400);

    const big = new FormData();
    big.set("title", "T");
    big.set("content", "C");
    big.append("images", new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.png"));
    const tooBig = await call("/api/posts", { method: "POST", body: big, headers: { Authorization: "Bearer secret-token" } });
    expect(tooBig.status).toBe(413);
    expect([...bucket.objects.keys()]).toEqual([]);
  });

  it("generates rss.xml and sitemap.xml from R2", async () => {
    await bucket.put("posts/2026/enero/a_01_01.md", post("a", "2026-01-01"));
    const rss = await call("/rss.xml");
    expect(rss.headers.get("Content-Type")).toContain("application/rss+xml");
    expect(await rss.text()).toContain("https://blog.example/post/a");
    const sitemap = await call("/sitemap.xml");
    expect(sitemap.headers.get("Content-Type")).toContain("application/xml");
    expect(await sitemap.text()).toContain("https://blog.example/post/a");
  });

  it("returns JSON 404 for unknown API paths and missing images, and rejects traversal", async () => {
    expect((await call("/api/nope")).status).toBe(404);
    expect((await call("/images/posts/missing.png")).status).toBe(404);
    expect((await call("/images/posts/..%2F..%2Fposts%2Fx.png")).status).toBe(404);
  });
});
