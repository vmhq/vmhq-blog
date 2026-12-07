import { parseFrontmatter, type Post } from "../src/lib/parse-post";
import { createPost, isValidPost, sortPostsByNewest } from "../src/lib/post-model";
import type { BlobStore } from "./blob-store";

export async function loadAllPosts(store: BlobStore): Promise<Post[]> {
  const keys = (await store.listKeys("posts/")).filter((key) => key.endsWith(".md"));
  const posts = await Promise.all(
    keys.map(async (key) => {
      const raw = await store.readText(key);
      if (raw === null) return null;
      const { data, body } = parseFrontmatter(raw);
      return createPost(data, body);
    })
  );
  return sortPostsByNewest(posts.filter((post): post is Post => post !== null && isValidPost(post)));
}
