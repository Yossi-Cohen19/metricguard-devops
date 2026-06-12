import type { ReactNode } from "react";
import Link from "next/link";
import { ShieldCheck, Terminal, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";

const clerkKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
export const isClerkConfiguredForAuth =
  Boolean(clerkKey && clerkKey.startsWith("pk_") && clerkKey.length > 20);

export const clerkDarkAppearance = {
  variables: {
    colorBackground: "#0b1120",
    colorInputBackground: "#0f172a",
    colorText: "#e5e7eb",
    colorTextSecondary: "#94a3b8",
    colorPrimary: "#3b82f6",
    colorDanger: "#f87171",
    borderRadius: "0.5rem",
  },
  elements: {
    rootBox: "w-full",
    cardBox: "w-full shadow-none",
    card: "w-full border border-white/10 bg-slate-950/85 shadow-2xl backdrop-blur-xl",
    headerTitle: "text-slate-50",
    headerSubtitle: "text-slate-400",
    socialButtonsBlockButton:
      "border-white/10 bg-slate-900/70 text-slate-100 transition hover:-translate-y-px hover:border-emerald-400/30 hover:bg-slate-900 hover:shadow-[0_10px_30px_rgba(16,185,129,0.12)]",
    dividerLine: "bg-white/10",
    dividerText: "text-slate-500",
    formFieldLabel: "text-slate-300",
    formFieldInput:
      "border-white/10 bg-slate-900/70 text-slate-50 placeholder:text-slate-500 focus:border-emerald-400/50 focus:shadow-[0_0_0_3px_rgba(16,185,129,0.12)]",
    formButtonPrimary:
      "bg-blue-500 text-white transition hover:-translate-y-px hover:bg-blue-400 hover:shadow-[0_14px_34px_rgba(59,130,246,0.26)]",
    footer: "bg-transparent",
    footerActionText: "text-slate-400",
    footerActionLink: "text-emerald-300 hover:text-emerald-200",
    identityPreviewText: "text-slate-300",
    identityPreviewEditButton: "text-emerald-300",
  },
} as const;

const PROOFS = [
  { icon: Terminal, label: "Local CLI", value: "No source leaves CI" },
  { icon: Zap, label: "Policy gate", value: "Blocks high-cardinality waste" },
  { icon: ShieldCheck, label: "Evidence trail", value: "Owners, SARIF, and blast radius" },
];

export function AuthShell({ children, mode }: { children: ReactNode; mode: "sign-in" | "sign-up" }) {
  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#0a0f1c] px-4 py-10 text-slate-50">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(900px_520px_at_18%_4%,rgba(16,185,129,0.18),transparent_62%),radial-gradient(760px_480px_at_82%_8%,rgba(124,58,237,0.18),transparent_60%),linear-gradient(180deg,#0a0f1c,#070b14_62%,#050812)]"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[linear-gradient(to_right,rgba(148,163,184,0.05)_1px,transparent_1px),linear-gradient(to_bottom,rgba(148,163,184,0.05)_1px,transparent_1px)] bg-[size:28px_28px] [mask-image:radial-gradient(ellipse_70%_62%_at_50%_12%,#000_36%,transparent_84%)]"
      />

      <div className="relative z-10 grid w-full max-w-5xl gap-8 lg:grid-cols-[minmax(0,0.9fr)_430px] lg:items-center">
        <section className="hidden lg:block">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-400/10 px-3 py-1 font-mono text-[10px] uppercase tracking-widest text-emerald-200">
            MetricGuard command center
          </div>
          <h1 className="mt-5 max-w-xl text-4xl font-semibold tracking-tight md:text-5xl">
            {mode === "sign-in" ? "Resume your scan posture." : "Start with the scanner your CI can enforce."}
          </h1>
          <p className="mt-4 max-w-lg text-base leading-relaxed text-slate-400">
            Sign in to review uploaded scans, owner queues, policy gates, and the
            financial context behind each observability finding.
          </p>

          <div className="mt-8 grid max-w-xl gap-3">
            {PROOFS.map((proof) => (
              <div key={proof.label} className="flex items-center gap-3 rounded-lg border border-white/10 bg-slate-900/45 p-4 backdrop-blur">
                <div className="flex h-9 w-9 items-center justify-center rounded-md border border-emerald-400/20 bg-emerald-400/10 text-emerald-300">
                  <proof.icon aria-hidden="true" className="h-4 w-4" />
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-widest text-slate-500">
                    {proof.label}
                  </p>
                  <p className="text-sm text-slate-200">{proof.value}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="mx-auto w-full max-w-[430px]">
          {children}
        </section>
      </div>
    </main>
  );
}

export function AuthUnavailable({ mode }: { mode: "sign-in" | "sign-up" }) {
  return (
    <div className="rounded-xl border border-white/10 bg-slate-950/85 p-6 shadow-2xl backdrop-blur-xl">
      <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-emerald-400/20 bg-emerald-400/10 text-emerald-300">
        <ShieldCheck aria-hidden="true" className="h-5 w-5" />
      </div>
      <h2 className="mt-5 text-2xl font-semibold tracking-tight">
        {mode === "sign-in" ? "Sign-in is ready for Clerk." : "Sign-up is ready for Clerk."}
      </h2>
      <p className="mt-3 text-sm leading-relaxed text-slate-400">
        Add the Clerk publishable key to render the hosted auth form in local development.
        Public product pages and previews remain available without auth configuration.
      </p>
      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <Button asChild size="sm">
          <Link href="/">Back to landing</Link>
        </Button>
        <Button asChild size="sm" variant="outline" className="border-white/10 bg-slate-900/60 text-slate-200 hover:bg-slate-900">
          <Link href="/preview">View preview</Link>
        </Button>
      </div>
    </div>
  );
}
