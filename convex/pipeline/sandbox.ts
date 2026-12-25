"use node";

import { Daytona } from "@daytona/sdk";
import { findSuspects, type ConvexScan, type SourceFile } from "../lib/checks/convexAuth";
import { parseAudit } from "../lib/checks/dependencies";
import { checkRepoFiles } from "../lib/checks/repoFiles";
import type { NewFinding } from "../lib/checks/types";

// Runs inside the sandbox. Collects text files and package folders without running repo code.
const COLLECT = String.raw`
const fs = require("fs"), path = require("path");
const root = "/home/daytona/repo", files = [], locks = [], manifests = [];
let bytes = 0, total = 0;
(function walk(dir, depth) {
  if (depth > 8) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name), rel = path.relative(root, p);
    if (e.isDirectory()) {
      if (!["node_modules", ".git", "_generated", ".next", "dist"].includes(e.name)) walk(p, depth + 1);
    } else if (e.isFile()) {
      if (e.name === "package-lock.json") locks.push(path.dirname(rel));
      if (e.name === "package.json") manifests.push(path.dirname(rel));
      if (/\.([cm]?[jt]sx?|vue|svelte|astro|html|json|ya?ml|toml|py|rb|php|go|java|sh|md|txt)$/.test(e.name) || /^\.env/.test(e.name)) {
        if (/^(package-lock|npm-shrinkwrap)\.json$|^pnpm-lock|\.min\.js$/.test(e.name)) continue;
        total++;
        const size = fs.statSync(p).size;
        if (size < 300000 && bytes + size < 8000000 && files.length < 1500) {
          bytes += size;
          files.push({ path: rel, text: fs.readFileSync(p, "utf8") });
        }
      }
    }
  }
})(root, 0);
fs.writeFileSync("/home/daytona/collected.json", JSON.stringify({ files, total, locks, manifests }));
`;

const MAX_PROJECTS = 3;
const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

export type RepoResult = { dependencies: NewFinding[]; auditErrors: string[]; audited: number; convex: ConvexScan; committed: NewFinding[]; files: number; total: number };

export async function scanRepo(repoUrl: string, log: (m: string) => Promise<unknown>): Promise<RepoResult> {
  const daytona = new Daytona();
  const sandbox = await daytona.v0.create(
    // The repo is untrusted: nothing from it is executed, and no BreakBot key is passed in.
    // Daytona restricts outbound network by account tier and rejects domainAllowList on lower
    // tiers. Set it here (GitHub and the npm registry) if the account is upgraded.
    { ephemeral: true, autoStopInterval: 10 },
    { timeout: 60 },
  );
  try {
    await log("Daytona sandbox started.");
    await sandbox.git.clone(repoUrl, "/home/daytona/repo", undefined, undefined, undefined, undefined, false, 1);
    await log("Cloned the repository into the sandbox.");

    await sandbox.fs.uploadFile(Buffer.from(COLLECT), "/home/daytona/collect.cjs");
    const run = await sandbox.process.executeCommand("node /home/daytona/collect.cjs", "/home/daytona", undefined, 60);
    if (run.exitCode !== 0) throw new Error("Could not read the repository files");
    const { files, total, locks, manifests } = JSON.parse(
      (await sandbox.fs.downloadFile("/home/daytona/collected.json")).toString("utf8"),
    ) as { files: SourceFile[]; total: number; locks: string[]; manifests: string[] };

    const dependencies: NewFinding[] = [];
    const auditErrors: string[] = [];
    let audited = 0;
    const dirs = (locks.length ? locks : manifests).slice(0, MAX_PROJECTS);
    for (const dir of dirs) {
      const label = dir || ".";
      const flags = "--package-lock-only --ignore-scripts --registry=https://registry.npmjs.org/";
      const lock = locks.length ? "" : `npm install ${flags} >/dev/null 2>&1; `;
      try {
        // npm audit exits non-zero when it finds something, so the exit code is not an error signal.
        await sandbox.process.executeCommand(
          `${lock}npm audit --json ${flags} > /home/daytona/audit.json 2>/dev/null; true`,
          `/home/daytona/repo${dir && dir !== "." ? `/${dir}` : ""}`,
          undefined,
          120,
        );
        const json = (await sandbox.fs.downloadFile("/home/daytona/audit.json")).toString("utf8");
        dependencies.push(...parseAudit(json, quote(label)));
        audited++;
      } catch (e) {
        auditErrors.push(`${label}: ${(e as Error).message.slice(0, 120)}`);
      }
    }
    const convexFiles = files.filter(
      (f) => /(?:^|\/)convex\//.test(f.path) && /\.[jt]sx?$/.test(f.path) && !/\.(?:d|test|spec)\.[jt]sx?$/.test(f.path),
    );
    return {
      dependencies,
      auditErrors,
      audited,
      convex: findSuspects(convexFiles),
      committed: checkRepoFiles(files),
      files: files.length,
      total,
    };
  } finally {
    await sandbox.delete().catch(() => undefined); // ephemeral + auto-stop is the backstop
  }
}
