"use node";

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalAction, type ActionCtx } from "../_generated/server";
import type { NewFinding } from "../lib/checks/types";
import { badge, survivalScore } from "../lib/score";
import { checkSuspects, MAX_SUSPECTS, writeSummary } from "./agents";
import { crawl } from "./crawl";
import { liveChecks } from "./liveChecks";
import { scanRepo } from "./sandbox";

// Each stage is its own action, chained through the scheduler, so no stage comes close to the
// action time limit: crawling -> live-checks -> sandbox + ai-checks -> report.
// If a partner service is down, its check is recorded as skipped and the scan carries on.

function helpers(ctx: ActionCtx, scanId: Id<"scans">) {
  return {
    log: (message: string) => ctx.runMutation(internal.scans.addEvent, { scanId, message, level: "info" }),
    skip: (check: string, reason: string) => ctx.runMutation(internal.scans.skipCheck, { scanId, check, reason }),
    save: async (findings: NewFinding[]) => {
      if (findings.length) await ctx.runMutation(internal.findings.addMany, { scanId, findings });
    },
    fail: (error: string) => ctx.runMutation(internal.scans.fail, { scanId, error }),
    stage: (stage: string) => ctx.runMutation(internal.scans.setStage, { scanId, stage }),
  };
}

export const runScan = internalAction({
  args: { scanId: v.id("scans") },
  handler: async (ctx, { scanId }) => {
    const h = helpers(ctx, scanId);
    const target = await h.stage("crawling");
    if (!target) return;
    if (!target.url) {
      await h.skip("live website", "Only the code is checked until you add your website and prove you own it.");
      await ctx.scheduler.runAfter(0, internal.pipeline.run.runRepo, { scanId });
      return;
    }
    let scripts: string[] = [];
    try {
      scripts = (await crawl(target.url, h.log)).scripts;
    } catch (e) {
      console.error("crawl failed", e);
      await h.skip("full site crawl", "Firecrawl did not respond, so only the home page's scripts are checked.");
    }
    await ctx.scheduler.runAfter(0, internal.pipeline.run.runLive, { scanId, scripts });
  },
});

export const runLive = internalAction({
  args: { scanId: v.id("scans"), scripts: v.array(v.string()) },
  handler: async (ctx, { scanId, scripts }) => {
    const h = helpers(ctx, scanId);
    const target = await h.stage("live-checks");
    if (!target?.url) return;
    try {
      await h.save(await liveChecks(target.url, scripts, h.log));
    } catch (e) {
      console.error("live checks failed", e);
      await h.fail(`Could not check ${target.url}: ${(e as Error).message}`);
      return;
    }
    await ctx.scheduler.runAfter(0, internal.pipeline.run.runRepo, { scanId });
  },
});

export const runRepo = internalAction({
  args: { scanId: v.id("scans") },
  handler: async (ctx, { scanId }) => {
    const h = helpers(ctx, scanId);
    const target = await h.stage("sandbox");
    if (!target) return;
    if (!target.repoUrl) {
      await h.skip("code", "No GitHub repo was added.");
    } else {
      try {
        const repo = await scanRepo(target.repoUrl, h.log);
        await h.save(repo.committed);
        await h.log(`Searched ${repo.files} code files for leaked keys.`);
        if (repo.files < repo.total) await h.skip("some code files", `${repo.total - repo.files} were too large or over the limit.`);
        await h.save(repo.dependencies);
        if (repo.audited > 0) await h.log(`Audited dependencies in ${repo.audited} project${repo.audited === 1 ? "" : "s"}.`);
        if (repo.audited === 0 || repo.auditErrors.length) {
          await h.skip("some dependencies", repo.auditErrors.join("; ") || "No package.json was found.");
        }

        const { publicCount, suspects, unparsed } = repo.convex;
        if (unparsed.length) await h.skip("some Convex files", `Could not parse ${unparsed.slice(0, 3).join(", ")}.`);
        await h.log(
          publicCount === 0
            ? "No Convex functions in this repo."
            : `Found ${publicCount} public Convex functions. ${suspects.length} never check who is calling.`,
        );
        if (suspects.length > MAX_SUSPECTS) {
          await h.skip(`${suspects.length - MAX_SUSPECTS} Convex functions`, `Only the first ${MAX_SUSPECTS} are reviewed per scan.`);
        }
        if (suspects.length && (await h.stage("ai-checks"))) await h.save(await checkSuspects(suspects, h.log));
      } catch (e) {
        console.error("repo scan failed", e);
        const why = "BreakBot could not open the GitHub repo. Check the link, and that the repo is public.";
        // With no live results either, a finished report would be an empty 100/100.
        if (!target.url) {
          await h.fail(why);
          return;
        }
        await h.skip("code", why);
      }
    }
    await ctx.scheduler.runAfter(0, internal.pipeline.run.runReport, { scanId });
  },
});

export const runReport = internalAction({
  args: { scanId: v.id("scans") },
  handler: async (ctx, { scanId }) => {
    const h = helpers(ctx, scanId);
    if (!(await h.stage("report"))) return;
    const { findings, skipped } = await ctx.runQuery(internal.scans.forReport, { scanId });
    const score = survivalScore(findings);
    let summary: string;
    try {
      summary = await writeSummary(score, findings, skipped);
    } catch (e) {
      console.error("summary failed", e);
      summary = findings.length
        ? `BreakBot found ${findings.length} issue${findings.length === 1 ? "" : "s"}. Start with the most severe ones below.`
        : "BreakBot found no issues in the checks it ran.";
    }
    await h.log(`Survival Score: ${score}/100. ${badge(score).label}.`);
    await ctx.runMutation(internal.scans.complete, { scanId, survivalScore: score, summary });
  },
});
