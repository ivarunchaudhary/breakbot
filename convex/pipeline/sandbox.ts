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

// Runs inside the sandbox. npm must never run inside the clone: a repo's own .npmrc can name a
// program for npm to start (git=./x.sh) even with --ignore-scripts. So only a cleaned package.json
// and the lockfile are copied to an empty folder. argv: project folder, output folder.
export const STAGE = String.raw`
const fs = require("fs"), path = require("path");
const [from, to] = process.argv.slice(2);
const read = (name) => {
  const p = path.join(from, name);
  if (!fs.existsSync(p)) return null;
  if (!fs.lstatSync(p).isFile()) throw new Error(name + " is not a regular file");
  return JSON.parse(fs.readFileSync(p, "utf8"));
};
let skipped = 0;
// Keep registry versions, tags and npm: aliases. Drop git, http, file and workspace links.
const clean = (deps) => {
  const out = {};
  for (const [name, spec] of Object.entries(deps && typeof deps === "object" ? deps : {})) {
    if (spec && typeof spec === "object") out[name] = clean(spec);
    else if (typeof spec === "string" && (/^(npm:|\$)/.test(spec) || !/[:\/\\]/.test(spec))) out[name] = spec;
    else skipped++;
  }
  return out;
};
const pkg = read("package.json") || {}, lock = read("package-lock.json");
const safe = { name: "audit", version: "0.0.0", private: true };
for (const k of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "overrides"]) {
  if (pkg[k]) safe[k] = clean(pkg[k]);
}
fs.mkdirSync(to, { recursive: true });
fs.writeFileSync(path.join(to, "package.json"), JSON.stringify(safe));
if (lock) fs.writeFileSync(path.join(to, "package-lock.json"), JSON.stringify(lock));
// With a lockfile every package is audited from the lockfile, so nothing is lost.
process.stdout.write(String(lock ? 0 : skipped));
`;
export const NPM_FLAGS =
  "--package-lock-only --ignore-scripts --git=/bin/false --userconfig=/dev/null --registry=https://registry.npmjs.org/";
const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

export type RepoResult = { dependencies: NewFinding[]; auditErrors: string[]; audited: number; convex: ConvexScan; committed: NewFinding[]; files: number; total: number };

export async function scanRepo(repoUrl: string, log: (m: string) => Promise<unknown>): Promise<RepoResult> {
  const daytona = new Daytona();
  const sandbox = await daytona.v0.create(
    // The repo is untrusted: nothing from it is executed (see STAGE), and no BreakBot key is passed in.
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
    if (dirs.length) await sandbox.fs.uploadFile(Buffer.from(STAGE), "/home/daytona/stage.cjs");
    for (const [n, dir] of dirs.entries()) {
      const label = dir || ".";
      const work = `/home/daytona/audit-${n}`;
      try {
        const staged = await sandbox.process.executeCommand(
          `node /home/daytona/stage.cjs ${quote(`/home/daytona/repo/${label}`)} ${work}`,
          "/home/daytona",
          undefined,
          30,
        );
        if (staged.exitCode !== 0) throw new Error("package.json could not be read");
        const lock = locks.length ? "" : `npm install ${NPM_FLAGS} >/dev/null 2>&1; `;
        // npm audit exits non-zero when it finds something, so the exit code is not an error signal.
        await sandbox.process.executeCommand(
          `${lock}npm audit --json ${NPM_FLAGS} > ${work}.json 2>/dev/null; true`,
          work,
          undefined,
          120,
        );
        const json = (await sandbox.fs.downloadFile(`${work}.json`)).toString("utf8");
        dependencies.push(...parseAudit(json, quote(label)));
        audited++;
        const skipped = Number(staged.result.trim());
        if (skipped > 0) auditErrors.push(`${label}: ${skipped} not from the npm registry`);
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
