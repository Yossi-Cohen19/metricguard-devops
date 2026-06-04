import type { Metadata } from 'next';
import { Badge } from '@/components/ui/badge';
import { AudienceToggle } from '@/components/faq/audience-toggle.client';
import { AudienceAwareList } from '@/components/faq/audience-aware-list.client';
import { PersonaCtaCard } from '@/components/faq/persona-cta-card.client';
import { CrossAudienceNudge } from '@/components/faq/cross-audience-nudge.client';
import { FaqGroup } from '@/components/faq/faq-group';
import { AUDIENCE_AWARE_FAQ } from '@/app/(public)/faq/faq-data';
import { resolveAudienceFromSearchParams, type Audience, type FaqSearchParams } from '@/lib/faq/audience';
import { buildFaqJsonLd } from '@/lib/faq/json-ld';

const TITLE_BY_AUDIENCE: Record<Audience, string> = {
  developer: 'FAQ for developers — MetricGuard',
  manager: 'FAQ for engineering leaders — MetricGuard',
};

const DESCRIPTION =
  'Answers to the top questions developers and engineering leaders ask about MetricGuard’s cardinality scanner.';

const SITE_ORIGIN = process.env.NEXT_PUBLIC_SITE_ORIGIN ?? 'https://dashboard.metricguard.io';

type PageProps = {
  searchParams: Promise<FaqSearchParams>;
};

export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  const sp = await searchParams;
  const raw = Array.isArray(sp.audience) ? sp.audience[0] : sp.audience;
  const hasExplicit = raw === 'dev' || raw === 'developer' || raw === 'manager';
  const audience = resolveAudienceFromSearchParams(sp);
  const title = hasExplicit ? TITLE_BY_AUDIENCE[audience] : 'FAQ — MetricGuard';
  return {
    title,
    description: DESCRIPTION,
    alternates: {
      canonical: '/faq', // Spec §6.2 + §9 — query-param URLs NEVER canonical
    },
  };
}

export default async function FaqPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const audience = resolveAudienceFromSearchParams(sp);
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(buildFaqJsonLd()) }}
      />
      {/* Hero — Spec §6.3 — compact, type-led, NO mesh-gradient */}
      <section className="border-b border-border bg-background">
        <div className="mx-auto max-w-5xl px-4 pb-12 pt-24 md:px-6 md:pb-16 md:pt-28">
          <div className="mb-4 flex items-center gap-3">
            <Badge variant="outline">FAQ</Badge>
            <span className="text-xs uppercase tracking-widest text-muted-foreground">
              <span
                aria-hidden="true"
                className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[var(--mg-danger,theme(colors.red.600))]"
              />
              {AUDIENCE_AWARE_FAQ[audience].label}
            </span>
          </div>
          <h1 className="text-[40px] font-extrabold leading-[44px] tracking-tight text-foreground md:text-[56px] md:leading-[60px]">
            Two audiences. One product.
          </h1>
          <p className="mt-4 max-w-2xl text-base text-muted-foreground md:text-lg">
            Pick the lens that matches your job. Toggle below — your choice is saved for next
            visit, and the URL updates so you can share it.
          </p>
        </div>
      </section>

      {/* Sticky audience toggle (Spec §6.1) */}
      <AudienceToggle current={audience} />

      <div className="mx-auto max-w-4xl px-4 py-8 md:px-6 md:py-12">
        {/* Shared block always visible (Spec §6.4) */}
        <section aria-label="Start here — for everyone" className="space-y-8">
          <header className="flex items-center gap-3">
            <Badge variant="outline">Start here</Badge>
            <h2 className="text-2xl font-bold tracking-tight md:text-3xl">For everyone</h2>
          </header>
          {AUDIENCE_AWARE_FAQ.shared.groups.map((g) => (
            <FaqGroup key={g.id} group={g} />
          ))}
        </section>

        <div
          data-testid="faq-section-divider"
          className="my-8 flex items-center gap-4"
          aria-hidden="true"
        >
          <span className="h-px flex-1 bg-border/60" />
          <span className="text-xs uppercase tracking-widest text-muted-foreground">
            Now pick your lens →
          </span>
          <span className="h-px flex-1 bg-border/60" />
        </div>

        {/* Both audience blocks render in DOM; inactive visibility:hidden (Spec §6.2) */}
        <AudienceAwareList current={audience} />

        {/* Per-audience CTA (Spec §6.7) */}
        <PersonaCtaCard audience={audience} />

        {/* Cross-audience share-link nudge (Spec §6.8) */}
        <CrossAudienceNudge current={audience} origin={SITE_ORIGIN} />
      </div>
    </>
  );
}
