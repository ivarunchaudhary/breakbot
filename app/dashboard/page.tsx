"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "@/convex/_generated/api";
import type { Doc, Id } from "@/convex/_generated/dataModel";
import { ProveOwnership } from "@/components/ProveOwnership";

function errMsg(e: unknown): string {
  if (e instanceof ConvexError) return String(e.data);
  return e instanceof Error ? e.message : "Something went wrong.";
}

export default function Dashboard() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const sites = useQuery(api.sites.list, isAuthenticated ? {} : "skip");
  const usage = useQuery(api.scans.usageToday, isAuthenticated ? {} : "skip");

  if (isLoading || (isAuthenticated && sites === undefined)) {
    return <p className="text-white/50">Loading…</p>;
  }
  if (!isAuthenticated) {
    return (
      <p>
        <a href="/sign-in" className="underline">Sign in</a> to scan your app.
      </p>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Your projects</h1>
        {usage && (
          <span className="text-sm text-white/50">
            Scans today: {usage.used}/{usage.limit}
          </span>
        )}
      </div>
      <LinkForm />
      {sites && sites.length === 0 && <p className="text-white/50">Nothing here yet. Paste a link above to start.</p>}
      <div className="space-y-4">
        {sites?.map((s) => <SiteCard key={s._id} site={s} />)}
      </div>
    </div>
  );
}

/** One box for a website or a GitHub link. With siteId, it adds the link to that project. */
function LinkForm({ siteId, placeholder }: { siteId?: Id<"sites">; placeholder?: string }) {
  const add = useMutation(api.sites.add);
  const connect = useMutation(api.sites.connect);
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (siteId) await connect({ siteId, target });
      else await add({ target });
      setTarget("");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  const label = placeholder ?? "Paste your GitHub or website link";
  return (
    <form onSubmit={onSubmit} className="space-y-2">
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          required
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          aria-label={label}
          placeholder={label}
          autoCapitalize="none"
          spellCheck={false}
          className={`min-w-0 flex-1 rounded-md border border-white/10 bg-white/5 px-3 ${siteId ? "py-1.5 text-sm" : "py-3"}`}
        />
        <button
          disabled={busy}
          className={
            siteId
              ? "rounded-md border border-white/20 px-3 py-1.5 text-sm disabled:opacity-50"
              : "rounded-md bg-white px-5 py-3 font-medium text-black disabled:opacity-50"
          }
        >
          Add
        </button>
      </div>
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    </form>
  );
}

function SiteCard({ site }: { site: Doc<"sites"> }) {
  const router = useRouter();
  const startScan = useMutation(api.scans.start);
  const remove = useMutation(api.sites.remove);
  const scans = useQuery(api.scans.listForSite, { siteId: site._id });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run<T>(fn: () => Promise<T>) {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const live = !!site.url && site.verified;
  const { url } = site;
  const scanLabel = live && site.repoUrl ? "Scan website and code" : live ? "Scan website" : "Scan my code";

  return (
    <div className="space-y-4 rounded-lg border border-white/10 p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 break-all">
          <div className="font-medium">{site.url ?? site.repoUrl}</div>
          {site.url && site.repoUrl && <div className="text-sm text-white/50">{site.repoUrl}</div>}
        </div>
        {live && (
          <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-300">Yours</span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        {(live || site.repoUrl) && (
          <button
            disabled={busy}
            onClick={async () => {
              const res = await run(() => startScan({ siteId: site._id }));
              if (res) router.push(`/scans/${res.scanId}`);
            }}
            className="rounded-md bg-white px-4 py-2 font-medium text-black disabled:opacity-50"
          >
            {scanLabel}
          </button>
        )}
        <button
          disabled={busy}
          onClick={() => run(() => remove({ siteId: site._id }))}
          className="text-white/50 hover:text-white"
        >
          Remove
        </button>
        {error && <span role="alert" className="text-red-400">{error}</span>}
      </div>

      {url && !site.verified && <ProveOwnership site={{ ...site, url }} />}
      {!site.repoUrl && <LinkForm siteId={site._id} placeholder="Add this website's GitHub link" />}
      {!site.url && <LinkForm siteId={site._id} placeholder="Add your website link (optional)" />}

      {scans && scans.length > 0 && (
        <ul className="space-y-1 border-t border-white/10 pt-3 text-sm">
          {scans.map((s) => (
            <li key={s._id} className="flex justify-between">
              <Link href={`/scans/${s._id}`} className="hover:underline">
                {new Date(s.startedAt).toLocaleString()}
              </Link>
              <span className="text-white/60">
                {s.status}
                {s.survivalScore !== undefined && ` · ${s.survivalScore}/100`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
