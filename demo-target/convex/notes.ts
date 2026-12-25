import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";

// BUG (on purpose): returns every user's private notes to anyone.
export const listAll = query({
  args: {},
  handler: async (ctx) => await ctx.db.query("notes").take(50),
});

// BUG (on purpose): lets anyone change any user's note.
export const togglePin = mutation({
  args: { id: v.id("notes") },
  handler: async (ctx, { id }) => {
    const note = await ctx.db.get(id);
    if (note) await ctx.db.patch(id, { pinned: !note.pinned });
  },
});

// Safe: only the signed-in user's notes.
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const user = await ctx.auth.getUserIdentity();
    if (!user) return [];
    return await ctx.db.query("notes").withIndex("by_owner", (q) => q.eq("owner", user.subject)).take(50);
  },
});

// Safe: a public number for the landing page.
export const count = query({
  args: {},
  handler: async (ctx) => (await ctx.db.query("notes").take(100)).length,
});

export const seed = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (await ctx.db.query("notes").first()) return;
    const rows = [
      ["user_ada", "Bank PIN reminder", "Fake note: 0000", true],
      ["user_ada", "Birthday plans", "Fake note: surprise party on Friday", false],
      ["user_lin", "Salary talk", "Fake note: ask for a raise", false],
    ] as const;
    for (const [owner, title, body, pinned] of rows) await ctx.db.insert("notes", { owner, title, body, pinned });
  },
});
