import { beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, validCampaign } from "./helpers";
import { campaignCreators, campaignMods, clips, users } from "../../drizzle/schema";

const holder = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/lib/db/client", () => ({
  db: new Proxy({}, { get: (_t, p) => Reflect.get(holder.db as object, p) }),
}));

import * as campaignSvc from "@/lib/campaigns/service";
import * as clipSvc from "@/lib/clips/service";
import { getRoleForCampaign } from "@/lib/auth/roles";

/**
 * A Brand viewer is read-only: it can look at a campaign's posts and aggregate stats, but it must never be able
 * to approve, reject, delete, enter a Qualifying Audience %, or enter views. Every mutating action is called as
 * a Brand viewer and must be refused with no change to the post; the same calls are first shown to WORK for the
 * Owner on identical posts, so a refusal can't be a setup artefact.
 */
let db: Awaited<ReturnType<typeof createTestDb>>;
let A: string; // the campaign the Brand viewer is attached to
let B: string; // another campaign: the Brand viewer has no role there at all
let n = 0;
const PROOF = "https://youtu.be/aaaaaaaaaaa";

async function post(campaignId: string, over: Partial<typeof clips.$inferInsert> = {}) {
  const [row] = await db
    .insert(clips)
    .values({
      campaignId,
      creatorUserId: "c1",
      platform: "tiktok",
      url: `https://www.tiktok.com/@u/video/${9_000_000 + ++n}`,
      views: 5000,
      status: "pending",
      videoProofUrl: PROOF,
      ...over,
    })
    .returning();
  return row;
}
const snapshot = async (id: string) => (await db.select().from(clips).where(eq(clips.id, id)))[0];
const denied = (p: Promise<unknown>) => expect(p).rejects.toThrow(/Access denied/);

beforeAll(async () => {
  db = await createTestDb();
  holder.db = db;
  await db.insert(users).values([
    { id: "owner", username: "owner", isPlatformOwner: true },
    { id: "mod1", username: "mod1" },
    { id: "brandviewer", username: "brandviewer" },
    { id: "c1", username: "c1" },
  ]);
  A = (await campaignSvc.createCampaign("owner", { ...validCampaign, name: "A" })).id;
  B = (await campaignSvc.createCampaign("owner", { ...validCampaign, name: "B" })).id;
  await db.insert(campaignMods).values({ campaignId: A, userId: "mod1", addedBy: "owner" });
  await db.insert(campaignCreators).values([{ campaignId: A, userId: "c1" }, { campaignId: B, userId: "c1" }]);
  await campaignSvc.addBrand("owner", A, "brandviewer");
});

describe("the Brand viewer role", () => {
  it("is the brand role on its own campaign and has no role at all on another", async () => {
    expect(await getRoleForCampaign("brandviewer", A)).toBe("brand");
    expect(await getRoleForCampaign("brandviewer", B)).toBeNull();
  });

  it("control: the Owner CAN do every action below on a post like these (so a refusal means something)", async () => {
    const p = await post(A);
    await clipSvc.setQualifyingAudiencePct("owner", A, p.id, 60);
    await clipSvc.reviewClip("owner", A, p.id, { action: "approve" });
    expect((await snapshot(p.id)).status).toBe("approved");
    await clipSvc.reviewClip("owner", A, p.id, { action: "reject", reason: "control" });
    expect((await snapshot(p.id)).status).toBe("rejected");
    const carousel = await post(A, { platform: "instagram", isVideo: false, url: `https://www.instagram.com/p/CTRL${++n}` });
    await clipSvc.setManualViews("owner", A, carousel.id, "1500");
    expect((await snapshot(carousel.id)).manualViews).toBe(1500);
    await clipSvc.deleteClip("owner", A, p.id);
  });

  it("cannot approve or reject a post, and the post is left exactly as it was", async () => {
    const p = await post(A);
    const before = await snapshot(p.id);
    await denied(clipSvc.reviewClip("brandviewer", A, p.id, { action: "approve" }));
    await denied(clipSvc.reviewClip("brandviewer", A, p.id, { action: "reject", reason: "nope" }));
    expect(await snapshot(p.id)).toEqual(before);
  });

  it("cannot Post Approve, change a rejection reason, or mark a post paid", async () => {
    const p = await post(A);
    await clipSvc.reviewClip("owner", A, p.id, { action: "reject", reason: "original reason" });
    const before = await snapshot(p.id);
    await denied(clipSvc.clipApprove("brandviewer", A, p.id));
    await denied(clipSvc.updateRejectionReason("brandviewer", A, p.id, "rewritten by brand"));
    const approved = await post(A);
    await clipSvc.setQualifyingAudiencePct("owner", A, approved.id, 60);
    await clipSvc.reviewClip("owner", A, approved.id, { action: "approve" });
    const approvedBefore = await snapshot(approved.id);
    await denied(clipSvc.markPaid("brandviewer", A, approved.id));
    expect(await snapshot(p.id)).toEqual(before);
    expect(await snapshot(approved.id)).toEqual(approvedBefore);
  });

  it("cannot delete a post", async () => {
    const p = await post(A);
    await denied(clipSvc.deleteClip("brandviewer", A, p.id));
    expect((await snapshot(p.id)).deletedAt).toBeNull();
  });

  it("cannot enter a Qualifying Audience %", async () => {
    const p = await post(A);
    await denied(clipSvc.setQualifyingAudiencePct("brandviewer", A, p.id, 75));
    const after = await snapshot(p.id);
    expect(after.qualifyingAudiencePct).toBeNull();
    expect(after.payout).toBeNull();
  });

  it("cannot enter or change views (manual view count), nor the post date or an early analytics unlock", async () => {
    const carousel = await post(A, { platform: "instagram", isVideo: false, url: `https://www.instagram.com/p/BRND${++n}` });
    await denied(clipSvc.setManualViews("brandviewer", A, carousel.id, "99999"));
    await denied(clipSvc.setPostedAt("brandviewer", A, carousel.id, "2026-10-01"));
    await denied(clipSvc.unlockAnalyticsEarly("brandviewer", A, carousel.id));
    expect((await snapshot(carousel.id)).manualViews).toBeNull();
  });

  it("cannot trigger a views refresh", async () => {
    const p = await post(A);
    await denied(clipSvc.refreshViews("brandviewer", A, p.id));
    await denied(clipSvc.refreshCampaignClips("brandviewer", A));
  });

  it("cannot act on a campaign it has no role on, either", async () => {
    const p = await post(B);
    await denied(clipSvc.reviewClip("brandviewer", B, p.id, { action: "approve" }));
    await denied(clipSvc.setQualifyingAudiencePct("brandviewer", B, p.id, 50));
    await denied(clipSvc.deleteClip("brandviewer", B, p.id));
  });

  it("cannot open the reviewer views (queue, history, creator roster) that carry the review controls and creator names", async () => {
    await denied(clipSvc.getReviewQueue("brandviewer", A));
    await denied(clipSvc.getClipHistory("brandviewer", A));
    await denied(clipSvc.getReviewerClipHistory("brandviewer", A, {}));
    await denied(clipSvc.getCreatorRoster("brandviewer", A));
  });

  it("can still read: the Brand feed works and never carries a creator's name", async () => {
    // a creator whose id and username are deliberately different, so a name leak can't hide behind an id match
    await db.insert(users).values({ id: "creator-opaque-id-77", username: "SecretCreatorName" });
    await db.insert(campaignCreators).values({ campaignId: A, userId: "creator-opaque-id-77" });
    await post(A, { creatorUserId: "creator-opaque-id-77" });
    const feed = await clipSvc.getBrandClipFeed("brandviewer", A);
    expect(feed.rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(feed)).not.toMatch(/SecretCreatorName/i);
  });

  // Known looseness, not a user-visible leak today: getBrandClipFeed returns whole post rows, which include the
  // creator's and reviewers' opaque user ids. The Brand screen is a server component that reads only url and id,
  // so none of it reaches the browser. Narrowing the query's columns would make the "never reaches a Brand" comment true.
  it.todo("Brand feed rows should not carry creator or reviewer user ids at all");
});
