import { Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';

// 2026-06-09 — Calendly / "Book a 30-min call" removed. Public surface points
// to email-only contact; the page no longer implies a self-serve sales call.
const MAILTO = 'mailto:contact@metricguard.io?subject=Enterprise%20inquiry&body=Repos%3A%20%0ACI%20provider%3A%20%0ATelemetry%20backend%3A%20%0ADeployment%20constraints%3A%20%0A&utm_source=pricing&utm_medium=marketing&utm_campaign=enterprise_cta';

export function EnterpriseContactCta() {
  return (
    <section id="enterprise-contact" aria-labelledby="enterprise-cta-heading" className="w-full border-y border-border/60 bg-card/40">
      <div className="mx-auto flex w-full max-w-6xl flex-col items-start gap-6 px-4 py-16 md:flex-row md:items-center md:justify-between">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">Enterprise</p>
          <h2 id="enterprise-cta-heading" className="mt-2 text-balance text-3xl font-bold tracking-tight md:text-4xl">
            Air-gap, on-prem, or volume above 50 credits?
          </h2>
          <p className="mt-3 text-muted-foreground">
            Email sales with repo count, CI provider, telemetry backend, and
            deployment constraints. We respond within one business day with a
            recommendation: Credits or Enterprise.
          </p>
        </div>
        <div className="flex flex-col gap-3 md:flex-row">
          <Button asChild size="lg">
            <a href={MAILTO}>
              <Mail className="mr-2 h-4 w-4" aria-hidden="true" />
              Email sales
            </a>
          </Button>
        </div>
      </div>
    </section>
  );
}
