import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CREDIT_BASE_PRICE } from '@/lib/pricing';

export interface FinalCtaBandProps {
  /** UTM source identifying which page rendered the band (e.g. "landing_final", "pricing_final"). */
  utmSource: string;
  headline?: string;
  subline?: string;
}

/**
 * Mesh-gradient closer band reused on landing + pricing.
 * RSC — no client JS. Two buttons: Get Started (filled --mg-danger) and
 * Talk to Sales (ghost, opens mailto).
 */
export function FinalCtaBand({
  utmSource,
  headline = 'Stop paying for cardinality you never agreed to.',
  subline = `One scan, $${CREDIT_BASE_PRICE}. Catch the line of code before it ships a five-figure invoice.`,
}: FinalCtaBandProps) {
  const signUpHref = `/sign-up?utm_source=${encodeURIComponent(utmSource)}&utm_medium=marketing`;
  const mailHref =
    `mailto:sales@metricguard.io?subject=${encodeURIComponent('MetricGuard inquiry — ' + utmSource)}` +
    `&body=${encodeURIComponent('Hi MetricGuard team,\n\nI saw your ' + utmSource + ' band and wanted to chat.\n\n')}`;

  return (
    <section className="relative isolate overflow-hidden border-t border-border">
      <div
        data-mg-mesh-gradient
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-[radial-gradient(circle_at_30%_20%,hsl(var(--primary)/0.18),transparent_55%),radial-gradient(circle_at_75%_75%,hsl(var(--severity-critical)/0.12),transparent_60%)]"
      />
      <div className="mx-auto flex max-w-4xl flex-col items-center gap-6 px-4 py-20 text-center md:px-6">
        <h2 className="text-balance text-3xl font-extrabold tracking-tight md:text-5xl">{headline}</h2>
        <p className="max-w-2xl text-base text-muted-foreground md:text-lg">{subline}</p>
        <div className="mt-2 flex flex-col items-center gap-3 sm:flex-row">
          <Button asChild size="lg">
            <Link href={signUpHref}>
              Get Started
              <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <a href={mailHref}>Talk to Sales</a>
          </Button>
        </div>
      </div>
    </section>
  );
}
