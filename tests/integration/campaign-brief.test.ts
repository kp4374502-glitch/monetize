import { beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, validCampaign } from "./helpers";
import { campaignMods, campaigns, users } from "../../drizzle/schema";
import type { ThumbnailStore } from "@/lib/campaigns/thumbnail-store";
import { png } from "../fixtures-images";

const holder = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/lib/db/client", () => ({
  db: new Proxy({}, { get: (_t, p) => Reflect.get(holder.db as object, p) }),
}));

import * as svc from "@/lib/campaigns/service";

/** In-memory stand-in for the private Vercel Blob store. */
function memoryStore() {
  const files = new Map<string, { bytes: Uint8Array; contentType: string }>();
  const store: ThumbnailStore = {
    async put(p, bytes, contentType) {
      files.set(p, { bytes, contentType });
    },
    async del(p) {
      files.delete(p);
    },
    async get(p) {
      const f = files.get(p);
      return f ? { stream: new Blob([new Uint8Array(f.bytes)]).stream(), contentType: f.contentType, size: f.bytes.length } : null;
    },
  };
  return { store, files };
}

let db: Awaited<ReturnType<typeof createTestDb>>;

beforeAll(async () => {
  db = await createTestDb();
  holder.db = db;
  await db.insert(users).values([
    { id: "owner", username: "owner", isPlatformOwner: true },
    { id: "mod", username: "mod" },
    { id: "stranger", username: "stranger" },
  ]);
});

describe("creating a campaign with its brief", () => {
  it("stores description, links and the thumbnail; Discover and the Join screen show them", async () => {
    const { store, files } = memoryStore();
    const c = await svc.createCampaign("owner", { ...validCampaign, name: "With brief" }, null, png(1920, 1080), store);
    expect(c.description).toBe(validCampaign.description);
    expect(c.referenceLinks).toEqual(validCampaign.referenceLinks);
    expect(c.thumbnailPath).toMatch(/^campaign-thumbnails\/[0-9a-f-]{36}\.png$/);
    expect(files.get(c.thumbnailPath!)?.contentType).toBe("image/png");

    const card = (await svc.listDiscoverCampaigns(null)).find((r) => r.id === c.id)!;
    expect(card.thumbnailUrl).toMatch(new RegExp(`^/api/campaign-thumbnail/${c.id}\\?v=`));

    const join = await svc.getJoinableCampaign(c.id);
    expect(join).toMatchObject({ description: validCampaign.description, referenceLinks: validCampaign.referenceLinks });
    expect(join!.thumbnailUrl).toBe(card.thumbnailUrl);
    expect(await svc.getCampaignThumbnailPath(c.id)).toBe(c.thumbnailPath);
  });

  it("a wrong-size thumbnail is refused before anything is saved", async () => {
    const { store, files } = memoryStore();
    await expect(
      svc.createCampaign("owner", { ...validCampaign, name: "Bad thumb" }, null, png(2000, 2000), store),
    ).rejects.toThrow(/16:9/);
    expect(files.size).toBe(0);
    expect(await db.select().from(campaigns).where(eq(campaigns.name, "Bad thumb"))).toHaveLength(0);
  });

  it("description and at least one link are required", async () => {
    await expect(svc.createCampaign("owner", { ...validCampaign, description: "" })).rejects.toThrow(/Description is required/);
    await expect(svc.createCampaign("owner", { ...validCampaign, referenceLinks: [] })).rejects.toThrow(/at least one reference link/);
  });

  it("if the campaign row can't be written, the uploaded image is deleted again", async () => {
    const { store, files } = memoryStore();
    const spy = vi.spyOn(db, "insert").mockImplementationOnce(() => {
      throw new Error("database is down");
    });
    await expect(
      svc.createCampaign("owner", { ...validCampaign, name: "DB down" }, null, png(1920, 1080), store),
    ).rejects.toThrow(/database is down/);
    spy.mockRestore();
    expect(files.size).toBe(0); // uploaded, then removed — no orphaned blob
  });
});

describe("editing the brief later (Owner/Admin)", () => {
  it("updates text and links, replaces the thumbnail and deletes the old image", async () => {
    const { store, files } = memoryStore();
    const c = await svc.createCampaign("owner", { ...validCampaign, name: "Edit me" }, null, png(1920, 1080), store);
    const before = c.thumbnailPath!;

    await svc.updateCampaignBrief(
      "owner",
      c.id,
      { description: "New brief", referenceLinks: ["https://a.com", "https://b.com"] },
      png(1280, 720),
      store,
    );
    const [after] = await db.select().from(campaigns).where(eq(campaigns.id, c.id));
    expect(after.description).toBe("New brief");
    expect(after.referenceLinks).toEqual(["https://a.com", "https://b.com"]);
    expect(after.thumbnailPath).not.toBe(before);
    expect(files.has(before)).toBe(false);
    expect(files.has(after.thumbnailPath!)).toBe(true);
  });

  it("without a new file the thumbnail is kept", async () => {
    const { store } = memoryStore();
    const c = await svc.createCampaign("owner", { ...validCampaign, name: "Keep thumb" }, null, png(1920, 1080), store);
    await svc.updateCampaignBrief("owner", c.id, { description: "Text only", referenceLinks: ["https://a.com"] }, null, store);
    const [after] = await db.select().from(campaigns).where(eq(campaigns.id, c.id));
    expect(after.thumbnailPath).toBe(c.thumbnailPath);
  });

  it("a Mod/CPE or an outsider can't edit it", async () => {
    const c = await svc.createCampaign("owner", { ...validCampaign, name: "Guarded" });
    await db.insert(campaignMods).values({ campaignId: c.id, userId: "mod", addedBy: "owner" });
    const brief = { description: "Hijack", referenceLinks: ["https://evil.example"] };
    await expect(svc.updateCampaignBrief("mod", c.id, brief)).rejects.toThrow(/Access denied/);
    await expect(svc.updateCampaignBrief("stranger", c.id, brief)).rejects.toThrow(/Access denied/);
  });

  it("older campaigns without a brief still load everywhere (columns are empty, not broken)", async () => {
    const c = await svc.createCampaign("owner", { ...validCampaign, name: "Legacy" });
    await db.update(campaigns).set({ description: null, referenceLinks: [], thumbnailPath: null }).where(eq(campaigns.id, c.id));
    const card = (await svc.listDiscoverCampaigns(null)).find((r) => r.id === c.id)!;
    expect(card.thumbnailUrl).toBeNull();
    expect(await svc.getJoinableCampaign(c.id)).toMatchObject({ description: null, referenceLinks: [], thumbnailUrl: null });
    expect(await svc.getCampaignThumbnailPath(c.id)).toBeNull();
    expect(await svc.getCampaignThumbnailPath("not-a-uuid")).toBeNull();
  });
});
