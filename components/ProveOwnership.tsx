"use client";

import { useEffect, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Doc } from "@/convex/_generated/dataModel";
import { publicFolder, VERIFY_FILE, verifyFileOnGitHub } from "@/convex/lib/url";

const CHECK_EVERY_MS = 15_000;
const MAX_CHECKS = 40; // about 10 minutes

/** Ask GitHub for the default branch and site folder. Private repos get the usual defaults. */
function useVerifyLink(repoUrl: string | undefined, token: string) {
  const [repo, setRepo] = useState({ branch: "main", folder: "public" });
  useEffect(() => {
    if (!repoUrl) return;
    let cancelled = false;
    const base = `https://api.github.com/repos/${new URL(repoUrl).pathname.slice(1)}`;
    const json = async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`GitHub returned ${res.status}`);
      return res.json();
    };
    Promise.all([json(base), json(`${base}/contents`)])
      .then(([info, files]: [{ default_branch: string }, { name: string }[]]) => {
        if (!cancelled) setRepo({ branch: info.default_branch, folder: publicFolder(files.map((f) => f.name)) });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [repoUrl]);
  return repoUrl ? verifyFileOnGitHub(repoUrl, repo.branch, repo.folder, token) : null;
}

export function ProveOwnership({ site }: { site: Doc<"sites"> & { url: string } }) {
  const verify = useAction(api.pipeline.verify.verifySite);
  const link = useVerifyLink(site.repoUrl, site.verifyToken);
  const [waiting, setWaiting] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);

  useEffect(() => {
    if (!waiting) return;
    let checks = 0;
    const timer = setInterval(() => {
      // The card re-renders as verified on its own when this succeeds.
      verify({ siteId: site._id }).catch(() => undefined);
      if (++checks >= MAX_CHECKS) {
        setWaiting(false);
        setGaveUp(true);
      }
    }, CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, [waiting, verify, site._id]);

  function startWaiting() {
    setGaveUp(false);
    setWaiting(true);
  }

  return (
    <div className="space-y-3 rounded-md bg-white/5 p-4 text-sm">
      <p className="font-medium">Scan your live website too</p>
      <p className="text-white/60">
        First show that {new URL(site.url).hostname} is yours, so nobody else can scan it.
      </p>

      {link ? (
        <ol className="list-decimal space-y-2 pl-5">
          <li>
            <a
              href={link}
              target="_blank"
              rel="noreferrer"
              onClick={startWaiting}
              className="inline-block rounded-md bg-white px-3 py-1.5 font-medium text-black"
            >
              Open GitHub
            </a>{" "}
            The file is already filled in for you.
          </li>
          <li>
            On GitHub, click the green <strong>Commit changes</strong> button.
          </li>
          <li>Come back here. We check for you while your site updates.</li>
        </ol>
      ) : (
        <p>Add your GitHub link below and we will fill in the file for you.</p>
      )}

      <div role="status">
        {waiting && (
          <p className="text-amber-200">
            Waiting for your site to update. This usually takes a minute or two. Keep this page open.
          </p>
        )}
        {gaveUp && (
          <p className="text-red-400">
            We still can&apos;t see the file. {site.lastVerifyError} Check that your site finished updating, then try again.
          </p>
        )}
      </div>

      <details>
        <summary className="cursor-pointer text-white/60">Do it by hand instead</summary>
        <div className="mt-3 space-y-2">
          <p>Put a text file at this address:</p>
          <code className="block break-all font-mono text-xs">{`${site.url}/${VERIFY_FILE}`}</code>
          <p>It should contain only:</p>
          <code className="block select-all break-all font-mono text-xs">{site.verifyToken}</code>
          {!waiting && !gaveUp && site.lastVerifyError && <p className="text-red-400">{site.lastVerifyError}</p>}
          <button onClick={startWaiting} disabled={waiting} className="rounded-md border border-white/20 px-3 py-1.5 disabled:opacity-50">
            I added the file, start checking
          </button>
        </div>
      </details>
    </div>
  );
}
