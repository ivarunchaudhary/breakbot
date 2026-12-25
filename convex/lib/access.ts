import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

// Every read/write of user data goes through these helpers, so BreakBot
// never ships the "public function with no auth check" bug it scans for.

export async function getUser(ctx: QueryCtx): Promise<Doc<"users"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  return await ctx.db
    .query("users")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
    .unique();
}

/** For mutations: returns the signed-in user, creating the row on first use. */
export async function ensureUser(ctx: MutationCtx): Promise<Doc<"users">> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new ConvexError("Sign in first.");
  const existing = await ctx.db
    .query("users")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
    .unique();
  if (existing) return existing;
  const id = await ctx.db.insert("users", {
    tokenIdentifier: identity.tokenIdentifier,
    email: identity.email,
    name: identity.name,
  });
  return (await ctx.db.get(id))!;
}

export async function requireOwnedSite(
  ctx: QueryCtx,
  userId: Id<"users">,
  siteId: Id<"sites">,
): Promise<Doc<"sites">> {
  const site = await ctx.db.get(siteId);
  if (!site || site.userId !== userId) throw new ConvexError("Site not found.");
  return site;
}

/** A scan is readable by its owner, or by anyone if it is the public demo scan. */
export async function getReadableScan(
  ctx: QueryCtx,
  scanId: Id<"scans">,
): Promise<Doc<"scans"> | null> {
  const scan = await ctx.db.get(scanId);
  if (!scan) return null;
  if (scan.isDemo) return scan;
  const user = await getUser(ctx);
  if (!user || scan.userId !== user._id) return null;
  return scan;
}
