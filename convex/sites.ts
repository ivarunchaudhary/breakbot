import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { ensureUser, getUser, requireOwnedSite } from "./lib/access";
import { parseTarget } from "./lib/url";

const VERIFY_COOLDOWN_MS = 10_000;
const MAX_SITES_PER_USER = 10;

/** Show URL validation messages to the user instead of a generic server error. */
function parse<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    throw new ConvexError((e as Error).message);
  }
}

export const list = query({
  args: {},
  handler: async (ctx) => {
    const user = await getUser(ctx);
    if (!user) return [];
    return await ctx.db
      .query("sites")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .order("desc")
      .collect();
  },
});

/** Add a website or a GitHub repo from one text box. */
export const add = mutation({
  args: { target: v.string() },
  handler: async (ctx, { target }) => {
    const user = await ensureUser(ctx);
    const { url, repoUrl } = parse(() => parseTarget(target));

    const existing = url
      ? await ctx.db
          .query("sites")
          .withIndex("by_user_url", (q) => q.eq("userId", user._id).eq("url", url))
          .first()
      : await ctx.db
          .query("sites")
          .withIndex("by_user_repo", (q) => q.eq("userId", user._id).eq("repoUrl", repoUrl))
          .first();
    if (existing) return existing._id;

    const mine = await ctx.db
      .query("sites")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .take(MAX_SITES_PER_USER);
    if (mine.length >= MAX_SITES_PER_USER) {
      throw new ConvexError(`You can add up to ${MAX_SITES_PER_USER} projects.`);
    }
    return await ctx.db.insert("sites", {
      userId: user._id,
      url,
      repoUrl,
      verifyToken: `breakbot-${crypto.randomUUID()}`,
      verified: false,
    });
  },
});

/** Add the missing half (website or repo) to a project, or change its repo. */
export const connect = mutation({
  args: { siteId: v.id("sites"), target: v.string() },
  handler: async (ctx, { siteId, target }) => {
    const user = await ensureUser(ctx);
    const site = await requireOwnedSite(ctx, user._id, siteId);
    const { url, repoUrl } = parse(() => parseTarget(target));
    if (url) {
      // Swapping the address of a verified project would carry the proof to a site nobody proved.
      if (site.url) throw new ConvexError("This project already has a website. Add the other one as a new project.");
      await ctx.db.patch(siteId, { url, verified: false, verifiedAt: undefined, changedAt: Date.now() });
    } else {
      await ctx.db.patch(siteId, { repoUrl, changedAt: Date.now() });
    }
  },
});

export const remove = mutation({
  args: { siteId: v.id("sites") },
  handler: async (ctx, { siteId }) => {
    const user = await ensureUser(ctx);
    await requireOwnedSite(ctx, user._id, siteId);
    await ctx.db.delete(siteId);
  },
});

/**
 * Step 1 of verification (called by the verify action): checks ownership and the
 * cooldown, records the attempt, and returns what the action needs to fetch.
 */
export const beginVerify = internalMutation({
  args: { siteId: v.id("sites"), tokenIdentifier: v.string() },
  handler: async (ctx, { siteId, tokenIdentifier }) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", tokenIdentifier))
      .unique();
    if (!user) throw new ConvexError("Sign in first.");
    const site = await requireOwnedSite(ctx, user._id, siteId);
    if (!site.url) throw new ConvexError("Add your website first.");

    const now = Date.now();
    if (site.lastVerifyAttemptAt && now - site.lastVerifyAttemptAt < VERIFY_COOLDOWN_MS) {
      throw new ConvexError("Please wait a few seconds before verifying again.");
    }
    await ctx.db.patch(siteId, { lastVerifyAttemptAt: now });
    return { url: site.url, verifyToken: site.verifyToken };
  },
});

/** Step 2: store the result of the fetch. */
export const finishVerify = internalMutation({
  args: { siteId: v.id("sites"), ok: v.boolean(), error: v.optional(v.string()) },
  handler: async (ctx, { siteId, ok, error }) => {
    await ctx.db.patch(
      siteId,
      ok
        ? { verified: true, verifiedAt: Date.now(), changedAt: Date.now(), lastVerifyError: undefined }
        : { lastVerifyError: error ?? "Verification failed." },
    );
  },
});
