import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { ensureUser, getReadableScan, getUser, requireOwnedSite } from "./lib/access";
import { eventLevel } from "./schema";

export const SCANS_PER_DAY = 2;
const CACHE_MS = 24 * 60 * 60 * 1000;
const WATCHDOG_MS = 15 * 60 * 1000; // a scan still running after this is marked failed

const utcDay = (ts: number) => new Date(ts).toISOString().slice(0, 10);

/**
 * Start a scan. Returns { scanId, reused } where reused=true means an in-flight or
 * <24h-old finished scan was returned instead of starting a new one.
 * Reused scans do NOT count toward the daily limit.
 */
export const start = mutation({
  args: { siteId: v.id("sites"), force: v.optional(v.boolean()) },
  handler: async (ctx, { siteId, force }) => {
    const user = await ensureUser(ctx);
    const site = await requireOwnedSite(ctx, user._id, siteId);
    // A public repo can be scanned by anyone who can read it. A live site needs proof of ownership.
    if (!site.repoUrl && !site.verified) {
      throw new ConvexError("Prove that you own this website before scanning it.");
    }

    const now = Date.now();
    const latest = await ctx.db
      .query("scans")
      .withIndex("by_site", (q) => q.eq("siteId", siteId))
      .order("desc")
      .first();
    if (latest) {
      if (latest.status === "queued" || latest.status === "running") {
        return { scanId: latest._id, reused: true };
      }
      if (!force && latest.status === "done" && latest.startedAt > (site.changedAt ?? 0) && now - latest.startedAt < CACHE_MS) {
        return { scanId: latest._id, reused: true };
      }
    }

    const day = utcDay(now);
    const usage = await ctx.db
      .query("usage")
      .withIndex("by_user_day", (q) => q.eq("userId", user._id).eq("day", day))
      .unique();
    if ((usage?.scans ?? 0) >= SCANS_PER_DAY) {
      throw new ConvexError(`Daily limit reached (${SCANS_PER_DAY} scans per day). Try again tomorrow.`);
    }
    if (usage) await ctx.db.patch(usage._id, { scans: usage.scans + 1 });
    else await ctx.db.insert("usage", { userId: user._id, day, scans: 1 });

    const scanId = await ctx.db.insert("scans", {
      siteId,
      userId: user._id,
      status: "queued",
      startedAt: now,
    });
    await ctx.db.insert("scanEvents", { scanId, message: `Scan queued for ${site.verified && site.url ? site.url : site.repoUrl}`, level: "info", ts: now });
    await ctx.scheduler.runAfter(0, internal.pipeline.run.runScan, { scanId });
    await ctx.scheduler.runAfter(WATCHDOG_MS, internal.scans.watchdog, { scanId });
    return { scanId, reused: false };
  },
});

export const get = query({
  args: { scanId: v.id("scans") },
  handler: async (ctx, { scanId }) => {
    const scan = await getReadableScan(ctx, scanId);
    if (!scan) return null;
    const site = await ctx.db.get(scan.siteId);
    return { ...scan, siteUrl: site?.url ?? site?.repoUrl ?? "(deleted project)" };
  },
});

export const events = query({
  args: { scanId: v.id("scans") },
  handler: async (ctx, { scanId }) => {
    if (!(await getReadableScan(ctx, scanId))) return [];
    return await ctx.db
      .query("scanEvents")
      .withIndex("by_scan", (q) => q.eq("scanId", scanId))
      .take(500);
  },
});

export const listForSite = query({
  args: { siteId: v.id("sites") },
  handler: async (ctx, { siteId }) => {
    const user = await getUser(ctx);
    if (!user) return [];
    const site = await ctx.db.get(siteId);
    if (!site || site.userId !== user._id) return [];
    return await ctx.db
      .query("scans")
      .withIndex("by_site", (q) => q.eq("siteId", siteId))
      .order("desc")
      .take(10);
  },
});

/** Public: the saved demo scan, so signed-out visitors can watch a replay. */
export const demo = query({
  args: {},
  handler: async (ctx) => {
    const scan = await ctx.db
      .query("scans")
      .withIndex("by_demo", (q) => q.eq("isDemo", true))
      .order("desc")
      .first();
    return scan?._id ?? null;
  },
});

/** Scans used today, for the dashboard. */
export const usageToday = query({
  args: {},
  handler: async (ctx) => {
    const user = await getUser(ctx);
    if (!user) return { used: 0, limit: SCANS_PER_DAY };
    const usage = await ctx.db
      .query("usage")
      .withIndex("by_user_day", (q) => q.eq("userId", user._id).eq("day", utcDay(Date.now())))
      .unique();
    return { used: usage?.scans ?? 0, limit: SCANS_PER_DAY };
  },
});

// ---- internal, called by the pipeline ----

export const addEvent = internalMutation({
  args: { scanId: v.id("scans"), message: v.string(), level: eventLevel },
  handler: async (ctx, args) => {
    await ctx.db.insert("scanEvents", { ...args, ts: Date.now() });
  },
});

export const setStage = internalMutation({
  args: { scanId: v.id("scans"), stage: v.string() },
  returns: v.union(v.null(), v.object({ url: v.optional(v.string()), repoUrl: v.optional(v.string()) })),
  // url is only returned once ownership is proven, so no stage can touch an unproven site.
  // Returns the target, or null when the scan has already ended (for example, timed out)
  // and the stage must not run.
  handler: async (ctx, { scanId, stage }) => {
    const scan = await ctx.db.get(scanId);
    if (!scan || scan.status === "done" || scan.status === "failed") return null;
    const site = await ctx.db.get(scan.siteId);
    if (!site) return null;
    await ctx.db.patch(scanId, { stage, status: "running" });
    return { url: site.verified ? site.url : undefined, repoUrl: site.repoUrl };
  },
});

/** Record a check that could not run, so the report never looks cleaner than it is. */
export const skipCheck = internalMutation({
  args: { scanId: v.id("scans"), check: v.string(), reason: v.string() },
  handler: async (ctx, { scanId, check, reason }) => {
    const scan = await ctx.db.get(scanId);
    if (!scan) return;
    await ctx.db.patch(scanId, { skipped: [...(scan.skipped ?? []), check] });
    await ctx.db.insert("scanEvents", { scanId, message: `Skipped: ${check}. ${reason}`, level: "warn", ts: Date.now() });
  },
});

/** Everything the report stage needs. */
export const forReport = internalQuery({
  args: { scanId: v.id("scans") },
  handler: async (ctx, { scanId }) => {
    const scan = await ctx.db.get(scanId);
    const findings = await ctx.db
      .query("findings")
      .withIndex("by_scan", (q) => q.eq("scanId", scanId))
      .take(200);
    return {
      skipped: scan?.skipped ?? [],
      findings: findings.map(({ checkId, severity, title }) => ({ checkId, severity, title })),
    };
  },
});

export const complete = internalMutation({
  args: { scanId: v.id("scans"), survivalScore: v.number(), summary: v.string() },
  handler: async (ctx, { scanId, survivalScore, summary }) => {
    const scan = await ctx.db.get(scanId);
    if (!scan || scan.status === "failed") return; // watchdog already gave up on it
    await ctx.db.patch(scanId, { status: "done", survivalScore, summary, finishedAt: Date.now() });
  },
});

export const fail = internalMutation({
  args: { scanId: v.id("scans"), error: v.string() },
  handler: async (ctx, { scanId, error }) => {
    const scan = await ctx.db.get(scanId);
    if (!scan || scan.status === "done" || scan.status === "failed") return;
    await ctx.db.patch(scanId, { status: "failed", error, finishedAt: Date.now() });
    await ctx.db.insert("scanEvents", { scanId, message: `Scan failed: ${error}`, level: "warn", ts: Date.now() });
  },
});

export const watchdog = internalMutation({
  args: { scanId: v.id("scans") },
  handler: async (ctx, { scanId }) => {
    const scan = await ctx.db.get(scanId);
    if (scan && (scan.status === "queued" || scan.status === "running")) {
      await ctx.db.patch(scanId, { status: "failed", error: "Timed out", finishedAt: Date.now() });
      await ctx.db.insert("scanEvents", { scanId, message: "Scan timed out and was stopped.", level: "warn", ts: Date.now() });
    }
  },
});
