import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, validCampaign } from "./helpers";
import { eq } from "drizzle-orm";
import { campaignCreators, campaigns, users } from "../../drizzle/schema";

const holder = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/lib/db/client", () => ({
  db: new Proxy({}, { get: (_t, p) => Reflect.get(holder.db as object, p) }),
}));

import * as campaignSvc from "@/lib/campaigns/service";

/**
 * listDiscoverCampaigns backs /explore. It must show only ACTIVE campaigns, derive every number
 * from real columns, and stay correct per-viewer (`joined`) without leaking anything else.
 */
let db: Awaited<ReturnType<typeof createTestDb>>;
let open: string; // active, partly spent, two creators
let fresh: string; // active, untouched budget
let gone: string; // archived — must never appear

beforeAll(async () => {
  db = await createTestDb();
  holder.db = db;
  await db.insert(users).values([
    { id: "owner", username: "owner", isPlatformOwner: true },
    { id: "alice", username: "alice" },
    { id: "bob", username: "bob" },
    { id: "carol", username: "carol" },
  ]);

  open = (
    await campaignSvc.createCampaign("owner", {
      ...validCampaign,
      name: "Open run",
      baseRate: 1.5,
      totalBudget: 12600,
      eligiblePlatforms: ["tiktok", "instagram"],
    })
  ).id;
  fresh = (
    await campaignSvc.createCampaign("owner", { ...validCampaign, name: "Brand new", baseRate: 2, totalBudget: 5000 })
  ).id;
  gone = (await campaignSvc.createCampaign("owner", { ...validCampaign, name: "Archived" })).id;
  await campaignSvc.archiveCampaign("owner", gone);

  // Mirrors what approving + marking a clip paid does to the row (lib/clips/service.ts).
  await db.update(campaigns).set({ budgetSpent: "3150" }).where(eq(campaigns.id, open));
  await db.insert(campaignCreators).values([
    { campaignId: open, userId: "alice" },
    { campaignId: open, userId: "bob" },
    { campaignId: open, userId: "carol", suspended: true },
  ]);
});

const find = (rows: Awaited<ReturnType<typeof campaignSvc.listDiscoverCampaigns>>, id: string) =>
  rows.find((r) => r.id === id)!;

describe("listDiscoverCampaigns", () => {
  it("lists active campaigns only — an archived one never reaches Discover", async () => {
    const ids = (await campaignSvc.listDiscoverCampaigns("alice")).map((c) => c.id);
    expect(ids).toContain(open);
    expect(ids).toContain(fresh);
    expect(ids).not.toContain(gone);
  });

  it("marks joined per viewer, so two creators see different cards for the same campaign", async () => {
    expect(find(await campaignSvc.listDiscoverCampaigns("alice"), open).joined).toBe(true);
    expect(find(await campaignSvc.listDiscoverCampaigns("stranger"), open).joined).toBe(false);
  });

  it("a signed-out visitor (null) sees the same active campaigns, none marked joined", async () => {
    const rows = await campaignSvc.listDiscoverCampaigns(null);
    expect(rows.map((c) => c.id)).toContain(open);
    expect(rows.map((c) => c.id)).not.toContain(gone);
    expect(rows.every((c) => c.joined === false)).toBe(true);
    expect(find(rows, open).creatorCount).toBe(2);
  });

  it("counts active creators and excludes suspended memberships", async () => {
    // alice + bob are active; carol is suspended and can't post, so she isn't advertised.
    expect(find(await campaignSvc.listDiscoverCampaigns("alice"), open).creatorCount).toBe(2);
    expect(find(await campaignSvc.listDiscoverCampaigns("alice"), fresh).creatorCount).toBe(0);
  });

  it("derives the rate and budget figures the card renders, straight from the campaign row", async () => {
    const row = find(await campaignSvc.listDiscoverCampaigns("alice"), open);
    expect(row.rate).toBe(1.5); // Base Rate = the CPM ceiling advertised as "$1.50/1K"
    expect(row.budget).toBe(12600);
    expect(row.spent).toBe(3150);
    expect(row.remaining).toBe(9450);
    expect(row.progress).toBeCloseTo(0.25, 6);
  });

  it("keeps progress inside 0..1 and never divides by a zero budget", async () => {
    for (const row of await campaignSvc.listDiscoverCampaigns("alice")) {
      expect(row.progress).toBeGreaterThanOrEqual(0);
      expect(row.progress).toBeLessThanOrEqual(1);
      expect(row.remaining).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(row.progress)).toBe(true);
    }
  });

  it("carries the platforms the card draws its chips from", async () => {
    expect(find(await campaignSvc.listDiscoverCampaigns("alice"), open).eligiblePlatforms).toEqual([
      "tiktok",
      "instagram",
    ]);
  });
});

/**
 * getJoinableCampaign backs the join screen on /campaigns/[id] for someone not on the campaign — the
 * landing spot for /explore's "View campaign" and campaign links shared on Discord (previously a 404).
 */
describe("getJoinableCampaign", () => {
  it("an active campaign: only the public /explore fields and brief, nothing financial", async () => {
    const c = await campaignSvc.getJoinableCampaign(open);
    expect(c).toMatchObject({ id: open, name: "Open run", rate: 1.5, eligiblePlatforms: ["tiktok", "instagram"] });
    expect(Object.keys(c!).sort()).toEqual([
      "basePayAmount", "baseRate", "brandName", "description", "eligiblePlatforms", "id", "name", "payoutType", "rate", "referenceLinks", "thumbnailUrl",
    ]); // the public brief, never the blob path
  });

  it("archived, paused or closed campaigns stay a plain 404", async () => {
    expect(await campaignSvc.getJoinableCampaign(gone)).toBeNull();
    for (const status of ["paused", "closed"] as const) {
      const id = (await campaignSvc.createCampaign("owner", { ...validCampaign, name: `Not open ${status}` })).id;
      await db.update(campaigns).set({ status }).where(eq(campaigns.id, id));
      expect(await campaignSvc.getJoinableCampaign(id)).toBeNull();
    }
  });

  it("an unknown id or a malformed one is null, never a database error", async () => {
    expect(await campaignSvc.getJoinableCampaign("00000000-0000-4000-8000-000000000000")).toBeNull();
    expect(await campaignSvc.getJoinableCampaign("not-a-uuid")).toBeNull();
  });

  it("joining from that screen makes the visitor a creator, so the link opens the campaign next time", async () => {
    const { getRoleForCampaign } = await import("@/lib/auth/roles");
    await db.insert(users).values({ id: "dave", username: "dave" });
    expect(await getRoleForCampaign("dave", fresh)).toBeNull();
    await campaignSvc.joinActiveCampaign("dave", fresh);
    expect(await getRoleForCampaign("dave", fresh)).toBe("creator");
  });
});
