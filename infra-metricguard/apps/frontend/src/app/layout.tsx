import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { headers } from "next/headers";
import { ClerkProvider } from "@clerk/nextjs";
import { LazyMotion, domAnimation } from "motion/react";
import { LazyMotionProvider } from "@/components/providers/lazy-motion-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/components/theme-provider";
import { ThemeToaster } from "@/components/ui/theme-toaster";
import { WebVitalsReporter } from "@/components/analytics/web-vitals-reporter.client";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "MetricGuard | Enterprise FinOps & Observability",
  description: "Shift-Left FinOps & Observability Scanner — Enterprise Dashboard",
};

const clerkKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const isClerkConfigured = clerkKey && clerkKey.startsWith("pk_") && clerkKey.length > 20;

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Per-request CSP nonce set by middleware.ts (strict-dynamic CSP).
  // Static pages rendered without the middleware (build-time pre-render)
  // have no nonce; the static CSP fallback in next.config.ts covers
  // those routes via the response-level header set.
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  const body = isClerkConfigured ? (
    <ClerkProvider publishableKey={clerkKey} dynamic nonce={nonce}>
      <ThemeProvider
        attribute="class"
        defaultTheme="dark"
        enableSystem
        disableTransitionOnChange
        nonce={nonce}
      >
        <TooltipProvider delayDuration={0}>
          <LazyMotion features={domAnimation}>
            {children}
          </LazyMotion>
          <ThemeToaster />
          <WebVitalsReporter />
        </TooltipProvider>
      </ThemeProvider>
    </ClerkProvider>
  ) : (
    <ThemeProvider
      attribute="class"
      defaultTheme="dark"
      enableSystem
      disableTransitionOnChange
      nonce={nonce}
    >
      <TooltipProvider delayDuration={0}>
        <LazyMotion features={domAnimation}>
          {children}
        </LazyMotion>
        <ThemeToaster />
        <WebVitalsReporter />
      </TooltipProvider>
    </ThemeProvider>
  );

  return (
    <html lang="en" suppressHydrationWarning className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="min-h-screen font-sans antialiased">
        {body}
      </body>
    </html>
  );
}
