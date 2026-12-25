"use client";

import Link from "next/link";
import { useAuth } from "@workos-inc/authkit-nextjs/components";

/** Static header used as the prerender fallback. */
export function HeaderShell() {
  return (
    <header className="border-b border-white/10">
      <div className="max-w-4xl mx-auto px-5 h-14 flex items-center font-semibold tracking-tight">
        🔨 BreakBot
      </div>
    </header>
  );
}

export function Header() {
  const { user, loading, signOut } = useAuth();
  return (
    <header className="border-b border-white/10">
      <div className="max-w-4xl mx-auto px-5 h-14 flex items-center justify-between">
        <Link href="/" className="font-semibold tracking-tight">
          🔨 BreakBot
        </Link>
        <nav className="flex items-center gap-4 text-sm">
          {loading ? null : user ? (
            <>
              <Link href="/dashboard" className="text-white/70 hover:text-white">
                Dashboard
              </Link>
              <button onClick={() => signOut()} className="text-white/70 hover:text-white">
                Sign out
              </button>
            </>
          ) : (
            // Plain <a>: sign-in must be a navigation, not a prefetch (sets a PKCE cookie)
            <a href="/sign-in" className="rounded-md bg-white text-black px-3 py-1.5 font-medium">
              Sign in
            </a>
          )}
        </nav>
      </div>
    </header>
  );
}
