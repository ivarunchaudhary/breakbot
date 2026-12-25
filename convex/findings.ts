import { v } from "convex/values";
import { internalMutation, query } from "./_generated/server";
import { getReadableScan } from "./lib/access";
import { severity } from "./schema";

const ORDER = { critical: 0, high: 1, medium: 2, low: 3 } as const;

export const listForScan = query({
  args: { scanId: v.id("scans") },
  handler: async (ctx, { scanId }) => {
    if (!(await getReadableScan(ctx, scanId))) return [];
    const rows = await ctx.db
      .query("findings")
      .withIndex("by_scan", (q) => q.eq("scanId", scanId))
      .take(200);
    return rows.sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
  },
});

export const addMany = internalMutation({
  args: {
    scanId: v.id("scans"),
    findings: v.array(
      v.object({
        checkId: v.string(),
        severity,
        title: v.string(),
        description: v.string(),
        evidence: v.string(), // caller must mask secrets before this point
        reproSteps: v.array(v.string()),
        fix: v.string(),
      }),
    ),
  },
  handler: async (ctx, { scanId, findings }) => {
    const scan = await ctx.db.get(scanId);
    if (!scan || scan.status !== "running") return;
    for (const f of findings) {
      await ctx.db.insert("findings", { scanId, ...f });
      await ctx.db.insert("scanEvents", {
        scanId,
        message: `[${f.severity}] ${f.title}`,
        level: "hit",
        ts: Date.now(),
      });
    }
  },
});
