import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const severity = v.union(
  v.literal("critical"),
  v.literal("high"),
  v.literal("medium"),
  v.literal("low"),
);

export const scanStatus = v.union(
  v.literal("queued"),
  v.literal("running"),
  v.literal("done"),
  v.literal("failed"),
);

export const eventLevel = v.union(
  v.literal("info"),
  v.literal("warn"),
  v.literal("hit"),
);

export default defineSchema({
  users: defineTable({
    tokenIdentifier: v.string(),
    email: v.optional(v.string()),
    name: v.optional(v.string()),
  }).index("by_token", ["tokenIdentifier"]),

  sites: defineTable({
    userId: v.id("users"),
    // At least one of url and repoUrl is set.
    url: v.optional(v.string()), // normalized origin, e.g. "https://example.com"
    repoUrl: v.optional(v.string()), // normalized "https://github.com/owner/repo"
    verifyToken: v.string(),
    verified: v.boolean(), // proves control of url; not needed to scan a public repo
    changedAt: v.optional(v.number()), // a scan older than this is out of date
    verifiedAt: v.optional(v.number()),
    lastVerifyAttemptAt: v.optional(v.number()), // throttles the Verify button
    lastVerifyError: v.optional(v.string()),
  })
    .index("by_user", ["userId"])
    .index("by_user_url", ["userId", "url"])
    .index("by_user_repo", ["userId", "repoUrl"]),

  scans: defineTable({
    siteId: v.id("sites"),
    userId: v.id("users"),
    status: scanStatus,
    stage: v.optional(v.string()), // "crawling", "live-checks", "sandbox", "ai-checks", "report"
    survivalScore: v.optional(v.number()),
    summary: v.optional(v.string()),
    skipped: v.optional(v.array(v.string())), // checks that could not run
    isDemo: v.optional(v.boolean()),
    error: v.optional(v.string()),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
  })
    .index("by_site", ["siteId"])
    .index("by_user", ["userId"])
    .index("by_demo", ["isDemo"]),

  findings: defineTable({
    scanId: v.id("scans"),
    checkId: v.string(), // "secrets", "exposedFiles", ...
    severity,
    title: v.string(),
    description: v.string(),
    evidence: v.string(), // always masked
    reproSteps: v.array(v.string()),
    fix: v.string(),
  }).index("by_scan", ["scanId"]),

  scanEvents: defineTable({
    scanId: v.id("scans"),
    message: v.string(),
    level: eventLevel,
    ts: v.number(),
  }).index("by_scan", ["scanId"]),

  usage: defineTable({
    userId: v.id("users"),
    day: v.string(), // UTC "2026-12-16"
    scans: v.number(),
  }).index("by_user_day", ["userId", "day"]),
});
