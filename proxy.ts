import { authkitProxy } from "@workos-inc/authkit-nextjs";

// Next.js 16 renamed middleware.ts → proxy.ts.
// Everything matched here requires sign-in except the paths listed below.
export default authkitProxy({
  middlewareAuth: {
    enabled: true,
    unauthenticatedPaths: ["/", "/sign-in", "/sign-up", "/callback", "/scans/:path*"],
  },
});

export const config = {
  matcher: [
    // Skip Next.js internals and static files (a catch-all breaks Tailwind v4 assets)
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest|txt)).*)",
    "/(api|trpc)(.*)",
  ],
};
