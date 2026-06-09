import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ScrollReveal } from '@/components/landing/scroll-reveal';

export interface FinalCtaBandProps {
  heading?: string;
  subhead?: string;
  /** Attribution tag woven into the mailto body for sales-source tracking. */
  sourceTag?: string;
}

export function FinalCtaBand({
  heading = 'Stop Paying for Metric Explosions',
  subhead = 'Start scanning in 30 seconds. Catch cardinality bombs before they reach production and save your team from 3 AM pages and surprise invoices.',
  sourceTag = 'landing-final-cta',
}: FinalCtaBandProps) {
  const mailto = `mailto:contact@metricguard.io?subject=MetricGuard%20Enterprise%20inquiry&body=Source%3A%20${encodeURIComponent(sourceTag)}`;
  return (
    <section className="mesh-gradient border-t border-border/40">
      <div className="mx-auto max-w-4xl px-4 py-20 text-center md:px-6 md:py-28">
        <ScrollReveal>
          <h2 className="text-3xl font-bold md:text-4xl">{heading}</h2>
          <p className="mx-auto mt-4 max-w-xl text-muted-foreground md:text-lg">{subhead}</p>
          <div className="mt-8 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
            <Button size="lg" className="mg-cta-glow" asChild>
              <Link href={`/sign-up?utm_source=${sourceTag}`}>
                Get Started
                <ArrowRight aria-hidden="true" className="ml-1 h-4 w-4" />
              </Link>
            </Button>
            <Button variant="outline" size="lg" asChild>
              <a href={mailto}>Talk to Sales</a>
            </Button>
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}
