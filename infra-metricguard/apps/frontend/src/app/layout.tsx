export const dynamic = "force-dynamic";

import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "sonner";
import "./globals.css";

export const metadata: Metadata = {
  title: "MetricGuard | Enterprise FinOps & Observability",
  description: "Shift-Left FinOps & Observability Scanner — Enterprise Dashboard",
};

const clerkKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const isClerkConfigured = clerkKey && clerkKey.startsWith("pk_") && clerkKey.length > 20;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const content = (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen font-sans antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem
          disableTransitionOnChange
        >
          <TooltipProvider delayDuration={0}>
            {children}
            <Toaster theme="dark" richColors closeButton />
          </TooltipProvider>
        </ThemeProvider>
      </body>
    </html>
  );

  if (!isClerkConfigured) {
    return content;
  }

  return <ClerkProvider publishableKey={clerkKey} dynamic>{content}</ClerkProvider>;
}
