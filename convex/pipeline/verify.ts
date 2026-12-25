"use node";

import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import { action } from "../_generated/server";
import { safeGet, UnsafeTargetError } from "./safeFetch";

export const VERIFY_PATH = "/.well-known/breakbot-verify.txt";

/** Fetch https://site/.well-known/breakbot-verify.txt and compare it to the site's token. */
export const verifySite = action({
  args: { siteId: v.id("sites") },
  handler: async (ctx, { siteId }): Promise<{ ok: boolean; error?: string }> => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("Sign in first.");

    const { url, verifyToken } = await ctx.runMutation(internal.sites.beginVerify, {
      siteId,
      tokenIdentifier: identity.tokenIdentifier,
    });

    let error: string | undefined;
    try {
      const res = await safeGet(url + VERIFY_PATH, { timeoutMs: 8_000, maxBytes: 4_096 });
      if (res.redirectedTo) {
        error = `${VERIFY_PATH} redirects to ${res.redirectedTo}. Serve the file directly (redirects are not followed).`;
      } else if (res.status !== 200) {
        error = `${VERIFY_PATH} returned HTTP ${res.status}.`;
      } else if (/^\s*<(?:!doctype|html)/i.test(res.body)) {
        // Single-page apps answer unknown paths with index.html and status 200.
        error = `The file is not there yet: your site returned a web page instead. Add the file, redeploy, then verify again.`;
      } else if (res.body.trim() !== verifyToken) {
        error = `${VERIFY_PATH} was found but does not contain your token.`;
      }
    } catch (e) {
      error =
        e instanceof UnsafeTargetError
          ? e.message
          : `Could not reach ${url}: ${(e as Error).message}`;
    }

    await ctx.runMutation(internal.sites.finishVerify, { siteId, ok: !error, error });
    return error ? { ok: false, error } : { ok: true };
  },
});
