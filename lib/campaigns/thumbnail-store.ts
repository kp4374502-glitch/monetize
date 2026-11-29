import { del, get, put } from "@vercel/blob";

/**
 * Where campaign thumbnails live — the only module that talks to Vercel Blob for them (the same
 * private store as analytics proof, see lib/clips/proof-store.ts). Blobs are PRIVATE; the public
 * /api/campaign-thumbnail/[id] route reads them with the server token and streams them out, so the
 * store itself never needs a public URL. Behind an interface so tests can use an in-memory store.
 */
export interface ThumbnailStore {
  put(pathname: string, bytes: Uint8Array, contentType: string): Promise<void>;
  del(pathname: string): Promise<void>;
  get(pathname: string): Promise<{ stream: ReadableStream<Uint8Array>; contentType: string; size: number } | null>;
}

function requireToken() {
  if (!process.env.BLOB_READ_WRITE_TOKEN) throw new Error("Image uploads aren't set up on this server (BLOB_READ_WRITE_TOKEN).");
}

export const vercelThumbnailStore: ThumbnailStore = {
  async put(pathname, bytes, contentType) {
    requireToken();
    await put(pathname, Buffer.from(bytes), {
      access: "private",
      contentType,
      addRandomSuffix: false, // the pathname already contains a random UUID
      allowOverwrite: false,
    });
  },
  async del(pathname) {
    requireToken();
    await del(pathname);
  },
  async get(pathname) {
    requireToken();
    const r = await get(pathname, { access: "private" });
    if (!r || r.statusCode !== 200) return null;
    return { stream: r.stream, contentType: r.blob.contentType, size: r.blob.size };
  },
};
