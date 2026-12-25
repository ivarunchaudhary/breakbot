"use client";

import Link from "next/link";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";

const CHECKS = [
  ["Leaked secrets", "API keys in your website or your GitHub repo"],
  ["Exposed files", "/.env, /.git/config and source maps served publicly"],
  ["Headers & cookies", "CSP, HSTS, framing, CORS, cookie flags"],
  ["Unprotected Convex functions", "Public queries and mutations with no auth check"],
  ["Vulnerable dependencies", "npm audit, run in an isolated Daytona sandbox"],
];

export default function Home() {
  const demoScanId = useQuery(api.scans.demo);
  return (
    <div className="space-y-14">
      <section className="space-y-5 pt-8">
        <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight leading-tight">
          AI wrote it. AI reviewed it.
          <br />
          <span className="text-white/50">Nobody actually attacked it. Until now.</span>
        </h1>
        <p className="text-lg text-white/70 max-w-2xl">
          Paste your GitHub or website link. BreakBot looks for the ways a stranger could break in,
          then tells you what it found and how to fix it.
        </p>
        <div className="flex gap-3">
          <a href="/sign-in" className="rounded-md bg-white text-black px-4 py-2 font-medium">
            Scan my app
          </a>
          {demoScanId && (
            <Link href={`/scans/${demoScanId}`} className="rounded-md border border-white/20 px-4 py-2">
              Try demo scan
            </Link>
          )}
        </div>
      </section>

      <section>
        <h2 className="text-sm uppercase tracking-wider text-white/50 mb-4">What it checks</h2>
        <ul className="grid sm:grid-cols-2 gap-3">
          {CHECKS.map(([title, body]) => (
            <li key={title} className="rounded-lg border border-white/10 p-4">
              <div className="font-medium">{title}</div>
              <div className="text-sm text-white/60">{body}</div>
            </li>
          ))}
        </ul>
      </section>

      <p className="text-sm text-white/50">
        BreakBot only scans a live website after you show it is yours. It reads pages and never
        changes anything, and it hides any key it finds.
      </p>
    </div>
  );
}
