import Link from 'next/link';
import { ArrowRight, Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ScrollReveal } from '@/components/landing/scroll-reveal';

// 2026-06-09 — copy + chrome rewrite. Old heading "Stop Paying for Metric
// Explosions" + subcopy / "Talk to Sales" button replaced with a tighter
// "Run the scan before the bill exists." + email-only sales surface. The
// mesh-gradient blue/purple SaaS treatment is dropped for a dark precise
// band with a subtle emerald top-edge sheen — same vocabulary as the rest
// of the page.

export interface FinalCtaBandProps {
  heading?: string;
  subhead?: string;
  /** Attribution tag woven into the mailto body for sales-source tracking. */
  sourceTag?: string;
}

export function FinalCtaBand({
  heading = 'Run the scan before the bill exists.',
  subhead = 'Start with credits in the CLI, or email us for Enterprise gates, live telemetry validation, and private deployment.',
  sourceTag = 'landing-final-cta',
}: FinalCtaBandProps) {
  const mailto = `mailto:contact@metricguard.io?subject=MetricGuard%20Enterprise%20inquiry&body=Source%3A%20${encodeURIComponent(sourceTag)}`;
  return (
    <section className="relative border-t border-border/40 bg-[#0a0e14]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400/40 to-transparent"
      />
      <div className="mx-auto max-w-4xl px-4 py-20 text-center md:px-6 md:py-28">
        <ScrollReveal>
          <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">{heading}</h2>
          <p className="mx-auto mt-4 max-w-2xl text-muted-foreground md:text-lg">{subhead}</p>
          <div className="mt-8 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
            <Button
              size="lg"
              className="bg-emerald-500 text-white hover:bg-emerald-400"
              asChild
            >
              <Link href={`/sign-up?utm_source=${sourceTag}`}>
                Get Started
                <ArrowRight aria-hidden="true" className="ml-1 h-4 w-4" />
              </Link>
            </Button>
            <Button
              variant="outline"
              size="lg"
              className="border-emerald-400/40 bg-emerald-400/5 text-emerald-200 hover:bg-emerald-400/10 hover:text-emerald-100"
              asChild
            >
              <a href={mailto}>
                <Mail aria-hidden="true" className="mr-2 h-4 w-4" />
                Email sales
              </a>
            </Button>
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}
