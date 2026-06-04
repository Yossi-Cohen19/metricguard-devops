import type { Metadata } from 'next';
import { Badge } from '@/components/ui/badge';
import { AudienceToggle } from '@/components/faq/audience-toggle.client';
import { AudienceAwareList } from '@/components/faq/audience-aware-list.client';
import { PersonaCtaCard } from '@/components/faq/persona-cta-card.client';
import { CrossAudienceNudge } from '@/components/faq/cross-audience-nudge.client';
import { AUDIENCE_AWARE_FAQ } from '@/app/(public)/faq/faq-data';
import { resolveAudienceFromSearchParams, type Audience, type FaqSearchParams } from '@/lib/faq/audience';
import { buildFaqJsonLd } from '@/lib/faq/json-ld';

// Task 5.7: 'everyone' is the default lens; titles cover all three audiences.
const TITLE_BY_AUDIENCE: Record<Audience, string> = {
  everyone: 'FAQ — MetricGuard',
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
  // Task 5.7: only developer/manager get persona-specific titles. The default
  // (no param, ?audience=everyone, or unknown) keeps the neutral "FAQ — MetricGuard".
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
  // Inc 3 Task 3.4 — SSR signal for the first-visit tooltip nudge. Server
  // cannot read localStorage so we use the absence of an explicit URL param as
  // the proxy. Subsequent visits land with an explicit audience param from
  // the toggle's router.replace, suppressing the tip on rehydrate.
  const rawAud = Array.isArray(sp.audience) ? sp.audience[0] : sp.audience;
  const hasExplicitAudience =
    rawAud === 'everyone' || rawAud === 'developer' || rawAud === 'dev' || rawAud === 'manager';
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
              {AUDIENCE_AWARE_FAQ[audience === 'everyone' ? 'shared' : audience].label}
            </span>
          </div>
          {/* Inc 3 Task 3.1: 40/44 mobile + 56/60 desktop Inter ExtraBold (preserved) */}
          <h1 className="text-[40px] font-extrabold leading-[44px] tracking-tight text-foreground md:text-[56px] md:leading-[60px]">
            Three audiences. One product.
          </h1>
          <p className="mt-4 max-w-2xl text-base text-muted-foreground md:text-lg">
            Pick the lens that matches your job. Toggle below — your choice is saved for next
            visit, and the URL updates so you can share it.
          </p>
        </div>
      </section>

      {/* Sticky audience toggle (Spec §6.1, Task 5.7 — now 3-way).
          Inc 3 Task 3.4: firstVisit prop drives the one-shot Radix Tooltip nudge. */}
      <AudienceToggle current={audience} firstVisit={!hasExplicitAudience} />

      <div className="mx-auto max-w-4xl px-4 py-8 md:px-6 md:py-12">
        {/* Inc 3 Task 3.5: labeled divider between toggle and lens body, preserved.
            Task 5.7 changes its semantic role from "shared → audience" to "toggle → lens",
            since the always-visible "Start here" section is now the body of the 'everyone'
            lens inside AudienceAwareList. Data-testid + my-8 rhythm intact. */}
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

        {/* All three audience blocks render in DOM; inactive visibility:hidden (Spec §6.2).
            Task 5.7: 'everyone' → shared block becomes the default lens body. */}
        <AudienceAwareList current={audience} />

        {/* Per-audience CTA (Spec §6.7) — only for dev/manager personas */}
        {audience !== 'everyone' && <PersonaCtaCard audience={audience} />}

        {/* Cross-audience share-link nudge (Spec §6.8) — only for dev/manager personas */}
        {audience !== 'everyone' && <CrossAudienceNudge current={audience} origin={SITE_ORIGIN} />}
      </div>
    </>
  );
}
