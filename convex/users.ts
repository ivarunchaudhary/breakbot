import { mutation, query } from "./_generated/server";
import { ensureUser, getUser } from "./lib/access";

export const me = query({
  args: {},
  handler: async (ctx) => await getUser(ctx),
});

/** Called once after sign-in so the users row exists before any query needs it. */
export const store = mutation({
  args: {},
  handler: async (ctx) => (await ensureUser(ctx))._id,
});
