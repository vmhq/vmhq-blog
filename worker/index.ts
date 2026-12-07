// Cloudflare Worker: serves the Vite build (static assets) and the Posts API.
// Posts and images live in R2 (binding POSTS). It reproduces the routing of the
// former nginx + Bun setup (nginx.conf):
//   /api/*, /rss.xml, /sitemap.xml  -> Posts API (api/handler.ts)
//   /images/posts/*                 -> images from R2, cached for a year
//   static files                    -> the build; js/css/images/fonts cached for a year
//   anything else                   -> index.html (SPA fallback)
import { handleRequest } from "../api/handler";
import { R2BlobStore } from "./r2-store";
import type { WorkerEnv } from "./types";

const DEFAULT_SITE_URL = "https://blog.vmhq.cl";
const STATIC_FILE = /\.(js|css|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot)$/i;
const STATIC_CACHE_CONTROL = "public, max-age=31536000, immutable";

function isApiPath(pathname: string): boolean {
  return (
    pathname.startsWith("/api/") ||
    pathname === "/rss.xml" ||
    pathname === "/sitemap.xml" ||
    pathname.startsWith("/images/posts/")
  );
}

function withHeader(response: Response, name: string, value: string): Response {
  const copy = new Response(response.body, response);
  copy.headers.set(name, value);
  return copy;
}

async function serveStatic(request: Request, url: URL, env: WorkerEnv): Promise<Response> {
  const response = await env.ASSETS.fetch(request);
  if (response.status === 404) {
    // A missing js/css/image file is a real 404; any other path is a client-side route.
    // The 404 must not keep the year-long cache that _headers gives /assets/*.
    if (STATIC_FILE.test(url.pathname)) return withHeader(response, "Cache-Control", "no-store");
    return env.ASSETS.fetch(new Request(new URL("/index.html", url), request));
  }
  if (response.ok && STATIC_FILE.test(url.pathname)) {
    return withHeader(response, "Cache-Control", STATIC_CACHE_CONTROL);
  }
  return response;
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const siteUrl = (env.SITE_URL || DEFAULT_SITE_URL).replace(/\/$/, "");

    // www.<domain> is an alias of the blog: send it to the canonical host.
    if (url.hostname.startsWith("www.") && url.hostname !== new URL(siteUrl).hostname) {
      return Response.redirect(`${siteUrl}${url.pathname}${url.search}`, 301);
    }

    if (isApiPath(url.pathname)) {
      return handleRequest(request, {
        BLOG_API_TOKEN: env.BLOG_API_TOKEN ?? "",
        SITE_URL: siteUrl,
        store: new R2BlobStore(env.POSTS),
      });
    }

    return serveStatic(request, url, env);
  },
};
