import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { ConvexClientProvider } from "@/components/ConvexClientProvider";
import { Header, HeaderShell } from "@/components/Header";
import { Suspense } from "react";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "BreakBot: AI security testing for vibe-coded apps",
  description: "AI wrote it. AI reviewed it. BreakBot attacks it and shows you what broke.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        {/* ConvexReactClient calls Math.random() on construction, which Next 16's
            prerender rejects outside a Suspense boundary. The fallback is a static shell. */}
        <Suspense fallback={<HeaderShell />}>
          <ConvexClientProvider>
            <Header />
            <main className="flex-1 w-full max-w-4xl mx-auto px-5 py-10">{children}</main>
          </ConvexClientProvider>
        </Suspense>
      </body>
    </html>
  );
}
