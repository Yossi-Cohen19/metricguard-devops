import { Mail, CalendarClock } from 'lucide-react';
import { Button } from '@/components/ui/button';

const MAILTO = 'mailto:sales@metricguard.io?subject=Enterprise%20inquiry&body=Use%20case%3A%20%0Aestimated%20repos%3A%20%0Atime%20zone%3A%20%0A&utm_source=pricing&utm_medium=marketing&utm_campaign=enterprise_cta';
const CALENDLY_URL = 'https://calendly.com/metricguard/30min';

export function EnterpriseContactCta() {
  return (
    <section id="enterprise-contact" aria-labelledby="enterprise-cta-heading" className="w-full border-y border-border/60 bg-card/40">
      <div className="mx-auto flex w-full max-w-6xl flex-col items-start gap-6 px-4 py-16 md:flex-row md:items-center md:justify-between">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-[color:var(--mg-info)]">Enterprise</p>
          <h2 id="enterprise-cta-heading" className="mt-2 text-balance text-3xl font-bold tracking-tight md:text-4xl">
            Air-gap, on-prem, or volume above 50 credits/mo?
          </h2>
          <p className="mt-3 text-muted-foreground">
            Talk to us about SSO, SCIM, offline license bundles, and a dedicated Slack channel for your team.
          </p>
        </div>
        <div className="flex flex-col gap-3 md:flex-row">
          <Button asChild size="lg" variant="outline">
            <a href={MAILTO}>
              <Mail className="mr-2 h-4 w-4" aria-hidden="true" />
              Email sales
            </a>
          </Button>
          <Button asChild size="lg">
            <a href={CALENDLY_URL} target="_blank" rel="noopener noreferrer">
              <CalendarClock className="mr-2 h-4 w-4" aria-hidden="true" />
              Book a 30-min call
            </a>
          </Button>
        </div>
      </div>
    </section>
  );
}
