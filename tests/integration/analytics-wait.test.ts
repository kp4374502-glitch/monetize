import { beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, validCampaign } from "./helpers";
import { campaignBrands, campaignCreators, campaignMods, campaigns, clips, notifications, platformAdmins, users } from "../../drizzle/schema";

const holder = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/lib/db/client", () => ({
  db: new Proxy({}, { get: (_t, p) => Reflect.get(holder.db as object, p) }),
}));

import * as campaignSvc from "@/lib/campaigns/service";
import * as svc from "@/lib/clips/service";
import * as basePay from "@/lib/clips/base-pay";

const LEGACY_SUBMITTED_AT = new Date("2026-11-20T12:00:00Z");

process.env.SCRAPECREATORS_API_KEY = "test-key";

/**
 * campaigns.require_analytics_wait: the 7-day wait before analytics proof can be paused per campaign
 * (Dec 2026, Wayinvideo GTA6). Proof, review and approval are unchanged; every other campaign keeps it.
 */
let db: Awaited<ReturnType<typeof createTestDb>>;
let n = 0;
const tiktok = () => `https://www.tiktok.com/@u/video/${800000 + ++n}`;
const proof = "https://youtu.be/abcdefghijk";
const sleep = async () => {};
const DAY = 24 * 60;
/** A ScrapeCreators answer for a post that went live `minutes` ago; null = no post time returned. */
const postedFetch = (minutes: number | null, views = 6000) =>
  (async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      aweme_detail: {
        statistics: { play_count: views, digg_count: 3 },
        desc: "x",
        video: { cover: { url_list: [] } },
        ...(minutes === null ? {} : { create_time: Math.floor(Date.now() / 1000) - minutes * 60 }),
      },
    }),
  })) as unknown as typeof fetch;
const submit = async (campaignId: string, minutes: number | null = 5) => {
  const { clip } = await svc.submitClip("c1", campaignId, tiktok(), { fetchImpl: postedFetch(minutes), sleep });
  // Dated before the Dec 2026 pay rules, so these tests keep exercising the terms they were written for.
  await db.update(clips).set({ submittedAt: LEGACY_SUBMITTED_AT }).where(eq(clips.id, clip.id));
  return clip;
};
const row = async (id: string) => (await db.select().from(clips).where(eq(clips.id, id)))[0];

async function campaign(name: string, extra: Record<string, unknown> = {}) {
  const c = await campaignSvc.createCampaign("owner", {
    ...validCampaign,
    name,
    baseRate: 2,
    maxPayPerPost: 300,
    payoutType: "base_pay_cpm",
    basePayAmount: 30,
    basePayMinTier1Pct: 30,
    ...extra,
  });
  await db.insert(campaignCreators).values({ campaignId: c.id, userId: "c1" });
  await db.insert(campaignMods).values({ campaignId: c.id, userId: "mod", addedBy: "owner" });
  return c;
}
async function paused(name: string, extra: Record<string, unknown> = {}) {
  const c = await campaign(name, extra);
  await svc.setAnalyticsWait("owner", c.id, false);
  return c;
}

beforeAll(async () => {
  db = await createTestDb();
  holder.db = db;
  await db.insert(users).values([
    { id: "owner", username: "owner", isPlatformOwner: true },
    { id: "admin", username: "admin" },
    { id: "mod", username: "mod" },
    { id: "brand", username: "brand" },
    { id: "c1", username: "c1" },
  ]);
  await db.insert(platformAdmins).values({ userId: "admin" });
});

describe("the setting", () => {
  it("is on for every campaign unless someone pauses it", async () => {
    expect((await campaign("Default")).requireAnalyticsWait).toBe(true);
  });

  it("only an Owner can change it", async () => {
    const c = await campaign("Roles");
    await db.insert(campaignBrands).values({ campaignId: c.id, userId: "brand", addedBy: "owner" });
    for (const actor of ["admin", "mod", "brand", "c1"]) {
      await expect(svc.setAnalyticsWait(actor, c.id, false)).rejects.toThrow(/Access denied/);
    }
    expect((await db.select().from(campaigns).where(eq(campaigns.id, c.id)))[0].requireAnalyticsWait).toBe(true);
  });

  it("refuses anything but true/false, and a campaign that doesn't use analytics proof", async () => {
    const c = await campaign("Input");
    await expect(svc.setAnalyticsWait("owner", c.id, "false")).rejects.toThrow();
    await svc.disableAnalyticsProof("owner", c.id);
    await expect(svc.setAnalyticsWait("owner", c.id, false)).rejects.toThrow(/doesn't use analytics proof/);
  });
});

describe("campaign with the wait paused", () => {
  it.each([
    ["5 minutes ago", 5],
    ["1 hour ago", 60],
    ["at an unknown time", null],
  ])("takes the analytics proof straight away for a post that went live %s", async (_label, minutes) => {
    const c = await paused(`Off ${_label}`);
    const clip = await submit(c.id, minutes);
    expect(clip.status).toBe("awaiting_analytics"); // still waiting for the proof itself
    const after = await svc.attachVideoProof("c1", c.id, clip.id, proof);
    expect(after).toMatchObject({ status: "pending", videoProofUrl: proof });
    // Nothing was invented to get there.
    expect(after).toMatchObject({ postedAtSetBy: null, analyticsUnlockedEarlyAt: null });
    expect(after.postedAt === null).toBe(minutes === null);
  });

  it("still requires proof, Post Approve and the % before base pay + CPM are earned", async () => {
    const c = await paused("Off full flow");
    const clip = await submit(c.id, null);
    await expect(svc.reviewClip("mod", c.id, clip.id, { action: "approve" })).rejects.toThrow(/Analytics proof is missing/);
    await expect(svc.setQualifyingAudiencePct("mod", c.id, clip.id, 60)).rejects.toThrow(/Analytics proof is missing/);
    await svc.attachVideoProof("c1", c.id, clip.id, proof);
    await expect(svc.reviewClip("mod", c.id, clip.id, { action: "approve" })).rejects.toThrow(/Post Approve this post first/);
    await svc.clipApprove("owner", c.id, clip.id);
    await svc.setQualifyingAudiencePct("mod", c.id, clip.id, 60);
    await svc.reviewClip("mod", c.id, clip.id, { action: "approve" });
    expect(await row(clip.id)).toMatchObject({ status: "approved", payout: "12.00", basePayStatus: "approved", basePayAmount: "30.00" });
  });

  it("works the same on a CPM-only campaign", async () => {
    const c = await paused("Off CPM only", { payoutType: "cpm" });
    const clip = await submit(c.id, 5);
    expect((await svc.attachVideoProof("c1", c.id, clip.id, proof)).status).toBe("pending");
  });

  it("leaves the 7-day window for submitting the post link alone", async () => {
    const c = await paused("Off window");
    await expect(submit(c.id, 8 * DAY)).rejects.toThrow(/within 7 days of posting/);
  });

  it("never sends the 'live for 7 days' notice, and has nothing to unlock early", async () => {
    const c = await paused("Off cron");
    const old = await submit(c.id, 5);
    await db.update(clips).set({ postedAt: new Date(Date.now() - 8 * DAY * 60_000) }).where(eq(clips.id, old.id));
    await svc.runAnalyticsGateSweep();
    expect(await db.select().from(notifications).where(eq(notifications.clipId, old.id))).toEqual([]);
    expect(await row(old.id)).toMatchObject({ status: "awaiting_analytics", analyticsUnlockNotifiedAt: null });
    await expect(svc.unlockAnalyticsEarly("mod", c.id, old.id)).rejects.toThrow(/isn't currently gate-locked/);
  });

  it("the daily sweep moves a waiting post that already has proof into review, whatever its post date", async () => {
    const c = await paused("Off sweep proof");
    const clip = await submit(c.id, null);
    await db.update(clips).set({ videoProofUrl: proof }).where(eq(clips.id, clip.id));
    await svc.runAnalyticsGateSweep();
    expect((await row(clip.id)).status).toBe("pending");
  });

  it("the base pay 'one analytics proof' message drops the 7 days", async () => {
    const c = await paused("Off message");
    const clip = await submit(c.id, 5);
    const error = await basePay.attachBasePayProof("c1", c.id, clip.id, proof).catch((e: Error) => e);
    expect((error as Error).message).toMatch(/one analytics proof/);
    expect((error as Error).message).not.toMatch(/7 days/);
  });
});

describe("posts already waiting, other campaigns, and turning the wait back on", () => {
  it("pausing frees this campaign's waiting posts only; restoring re-locks the ones with no proof", async () => {
    const wayin = await campaign("Wayin waiting");
    const other = await campaign("Other brand");
    const waiting = await submit(wayin.id, 5);
    const undated = await submit(wayin.id, null);
    const withProof = await submit(wayin.id, 5);
    await db.update(clips).set({ videoProofUrl: proof }).where(eq(clips.id, withProof.id));
    const theirs = await submit(other.id, 5);
    const theirsUndated = await submit(other.id, null);
    const theirsWithProof = await submit(other.id, 5);
    await db.update(clips).set({ videoProofUrl: proof }).where(eq(clips.id, theirsWithProof.id));

    await expect(svc.attachVideoProof("c1", wayin.id, waiting.id, proof)).rejects.toThrow(/7 days after the post went live/);
    expect(await svc.setAnalyticsWait("owner", wayin.id, false)).toEqual({ movedToPending: 1 });
    expect((await row(withProof.id)).status).toBe("pending");
    await svc.attachVideoProof("c1", wayin.id, waiting.id, proof);
    expect((await row(waiting.id)).status).toBe("pending");

    // The other campaign is exactly as before.
    expect((await db.select().from(campaigns).where(eq(campaigns.id, other.id)))[0].requireAnalyticsWait).toBe(true);
    expect((await row(theirsWithProof.id)).status).toBe("awaiting_analytics");
    await expect(svc.attachVideoProof("c1", other.id, theirs.id, proof)).rejects.toThrow(/7 days after the post went live/);
    await expect(svc.attachVideoProof("c1", other.id, theirsUndated.id, proof)).rejects.toThrow(/ask a Mod\/Admin\/Owner to confirm/);
    // ...and a paused campaign's id can't be used to get at another campaign's post.
    await expect(svc.attachVideoProof("c1", wayin.id, theirs.id, proof)).rejects.toThrow(/Post not found/);

    expect(await svc.setAnalyticsWait("owner", wayin.id, true)).toEqual({ movedToPending: 0 });
    await expect(svc.attachVideoProof("c1", wayin.id, undated.id, proof)).rejects.toThrow(/ask a Mod\/Admin\/Owner to confirm/);
    const fresh = await submit(wayin.id, 5);
    await expect(svc.attachVideoProof("c1", wayin.id, fresh.id, proof)).rejects.toThrow(/7 days after the post went live/);
    // Proof sent while the wait was paused stays in review, and can still be replaced.
    expect((await row(waiting.id)).status).toBe("pending");
    await svc.attachVideoProof("c1", wayin.id, waiting.id, "https://youtu.be/zyxwvutsrqp");
  });
});

describe("campaign with the wait on (every other campaign)", () => {
  it("keeps the 7-day gate, the post-date confirmation and the cron notice", async () => {
    const c = await campaign("On");
    const recent = await submit(c.id, 5);
    await expect(svc.attachVideoProof("c1", c.id, recent.id, proof)).rejects.toThrow(/7 days after the post went live/);
    const undated = await submit(c.id, null);
    await expect(svc.attachVideoProof("c1", c.id, undated.id, proof)).rejects.toThrow(/ask a Mod\/Admin\/Owner to confirm/);
    await svc.setPostedAt("mod", c.id, undated.id, new Date(Date.now() - 8 * DAY * 60_000));
    expect((await svc.attachVideoProof("c1", c.id, undated.id, proof)).status).toBe("pending");

    await db.update(clips).set({ postedAt: new Date(Date.now() - 8 * DAY * 60_000) }).where(eq(clips.id, recent.id));
    await svc.runAnalyticsGateSweep();
    const notes = await db.select().from(notifications).where(eq(notifications.clipId, recent.id));
    expect(notes.map((x) => x.type)).toEqual(["analytics_unlocked"]);
  });
});
