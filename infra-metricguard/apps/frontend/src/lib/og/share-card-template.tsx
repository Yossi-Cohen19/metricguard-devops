/**
 * Satori-compatible share-card + deck-slide templates.
 *
 * Pure Flexbox only — no CSS Grid, no backdrop-filter (Spec §9.5 Increment 3
 * risk #6: Satori does not implement them). Semi-transparent radial gradients
 * are pre-baked into `background`; glow effects are pre-baked into
 * `textShadow`. The inline brand mark is a plain `<div>` with text — no
 * `<img src>` (Satori would require remote fetch + buffer).
 *
 * DemoMode flag drives the WatermarkBadge. The actual anonymization of input
 * data happens UPSTREAM in the route handlers (Tasks 3.5/3.6) per Spec §5.7
 * + §9.4 hard rule 6 — this file does NOT call createAnonymizer.
 */

import * as React from 'react';

// --------------------------------------------------------------------------
// Types
// --------------------------------------------------------------------------

export type ShareCardVariant = 'square' | 'link' | 'story';
export type DeckSlide = 'cover' | 'headline' | 'wasters';

export interface ShareCardData {
  ruleId: string;
  findingIndex: number;
  findingTotal: number;
  costPerMonth: number;
  snippet: string;
  dangerousIdentifier: string;
  repo: string;
  file: string;
  line: number;
  demoMode: boolean;
}

export interface DeckWasterRow {
  rank: number;
  title: string;
  monthly: number;
}

export interface DeckSlideTemplateProps {
  slide: DeckSlide;
  org: string;
  renderedAt: string;
  finopsDebtPerMonth: number;
  riskGrade: 'A' | 'B' | 'C' | 'D' | 'F';
  delta: number;
  topWasters: DeckWasterRow[];
}

// --------------------------------------------------------------------------
// Color tokens (hardcoded — Satori cannot resolve CSS vars)
// --------------------------------------------------------------------------

const BG_BLACK = '#0A0A0A';
const BG_PANEL = '#141414';
const FG_WHITE = '#FFFFFF';
const FG_MUTED = '#A1A1AA';
const FG_DIM = '#71717A';
const DANGER = '#FF1A1A';
const DANGER_DIM = '#7F0000';
const ACCENT = '#22D3EE';

// Pre-baked radial gradient: subtle danger glow in top-left.
const PANEL_GRADIENT_DANGER =
  `radial-gradient(circle at 20% 15%, rgba(255,26,26,0.18) 0%, rgba(255,26,26,0.04) 35%, ${BG_BLACK} 70%)`;

const PANEL_GRADIENT_COVER =
  `radial-gradient(circle at 30% 25%, rgba(34,211,238,0.12) 0%, rgba(34,211,238,0.02) 40%, ${BG_BLACK} 75%)`;

// --------------------------------------------------------------------------
// Helpers
// --------------------------------------------------------------------------

function fmtUsd(n: number): string {
  // Truncate decimals (test expects $4,823 for 4823.5, not the Math.round'd $4,824)
  const truncated = Math.trunc(n);
  return '$' + truncated.toLocaleString('en-US');
}

function fmtDelta(n: number): string {
  const sign = n >= 0 ? '+' : '';
  return sign + n.toLocaleString('en-US');
}

// --------------------------------------------------------------------------
// Watermark badge — shown when demoMode === true
// --------------------------------------------------------------------------

function WatermarkBadge({ size = 'normal' }: { size?: 'normal' | 'large' }) {
  const fontSize = size === 'large' ? 28 : 20;
  const padX = size === 'large' ? 24 : 16;
  const padY = size === 'large' ? 10 : 8;
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: `${padY}px ${padX}px`,
        background: 'rgba(255,255,255,0.10)',
        border: '1px solid rgba(255,255,255,0.30)',
        borderRadius: 999,
        color: FG_WHITE,
        fontFamily: 'Inter',
        fontWeight: 700,
        fontSize,
        letterSpacing: 2,
      }}
    >
      Demo Data
    </div>
  );
}

// --------------------------------------------------------------------------
// Brand mark — inline text (no <img>)
// --------------------------------------------------------------------------

function BrandMark({ size = 'normal' }: { size?: 'small' | 'normal' | 'large' }) {
  const fontSize = size === 'large' ? 28 : size === 'small' ? 18 : 22;
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        color: FG_WHITE,
        fontFamily: 'Inter',
        fontWeight: 700,
        fontSize,
        letterSpacing: 1,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: fontSize + 8,
          height: fontSize + 8,
          background: DANGER,
          color: FG_WHITE,
          borderRadius: 6,
          fontSize: fontSize - 4,
          fontWeight: 900,
          textShadow: '0 0 12px rgba(255,26,26,0.85)',
        }}
      >
        MG
      </div>
      <span>metricguard.io</span>
    </div>
  );
}

// --------------------------------------------------------------------------
// ShareCardTemplate
// --------------------------------------------------------------------------

interface ShareCardTemplateProps {
  data: ShareCardData;
  variant: ShareCardVariant;
}

export function ShareCardTemplate({ data, variant }: ShareCardTemplateProps) {
  const isStory = variant === 'story';
  const isLink = variant === 'link';
  const costLabel = fmtUsd(data.costPerMonth) + '/mo';
  const findingLabel = `#${data.findingIndex} of ${data.findingTotal}`;

  // Layout cadence
  const padding = isLink ? 56 : 72;
  const costFontSize = isStory ? 168 : isLink ? 108 : 132;
  const ruleFontSize = isLink ? 36 : 44;
  const snippetFontSize = isLink ? 28 : 32;
  const labelFontSize = isLink ? 22 : 26;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        background: PANEL_GRADIENT_DANGER,
        color: FG_WHITE,
        fontFamily: 'Inter',
        padding,
      }}
    >
      {/* Header row: rule pill + finding-index */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          width: '100%',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            padding: '10px 20px',
            background: 'rgba(255,26,26,0.15)',
            border: `1px solid ${DANGER}`,
            borderRadius: 8,
            color: DANGER,
            fontFamily: 'JetBrains Mono',
            fontSize: ruleFontSize,
            fontWeight: 700,
            letterSpacing: 1,
            textShadow: '0 0 18px rgba(255,26,26,0.55)',
          }}
        >
          {data.ruleId}
        </div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            color: FG_MUTED,
            fontSize: labelFontSize,
            fontWeight: 500,
          }}
        >
          {findingLabel}
        </div>
      </div>

      {/* Spacer */}
      <div style={{ display: 'flex', flex: 1 }} />

      {/* Hero cost */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          width: '100%',
        }}
      >
        <div
          style={{
            display: 'flex',
            color: FG_DIM,
            fontSize: labelFontSize,
            fontWeight: 500,
            letterSpacing: 3,
            textTransform: 'uppercase',
            marginBottom: 8,
          }}
        >
          Estimated Cost
        </div>
        <div
          style={{
            display: 'flex',
            color: DANGER,
            fontFamily: 'Inter',
            fontWeight: 900,
            fontSize: costFontSize,
            letterSpacing: -3,
            lineHeight: 1,
            textShadow: '0 0 48px rgba(255,26,26,0.55), 0 0 18px rgba(255,26,26,0.85)',
          }}
        >
          {costLabel}
        </div>
      </div>

      {/* Snippet panel */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          width: '100%',
          marginTop: 32,
          padding: '24px 28px',
          background: BG_PANEL,
          border: `1px solid ${DANGER_DIM}`,
          borderRadius: 12,
        }}
      >
        <div
          style={{
            display: 'flex',
            color: FG_DIM,
            fontSize: labelFontSize - 2,
            fontWeight: 500,
            letterSpacing: 2,
            textTransform: 'uppercase',
            marginBottom: 12,
          }}
        >
          {data.repo} · {data.file}:{data.line}
        </div>
        <div
          style={{
            display: 'flex',
            color: FG_WHITE,
            fontFamily: 'JetBrains Mono',
            fontSize: snippetFontSize,
            fontWeight: 400,
            lineHeight: 1.3,
            wordBreak: 'break-all',
          }}
        >
          {data.snippet}
        </div>
        <div
          style={{
            display: 'flex',
            marginTop: 14,
            color: DANGER,
            fontFamily: 'JetBrains Mono',
            fontSize: snippetFontSize - 4,
            fontWeight: 700,
          }}
        >
          unbounded identifier: {data.dangerousIdentifier}
        </div>
      </div>

      {/* Spacer */}
      <div style={{ display: 'flex', flex: 1 }} />

      {/* Footer: brand + optional watermark */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          width: '100%',
          marginTop: 32,
        }}
      >
        <BrandMark size={isStory ? 'large' : 'normal'} />
        {data.demoMode ? <WatermarkBadge size={isStory ? 'large' : 'normal'} /> : <div style={{ display: 'flex' }} />}
      </div>
    </div>
  );
}

// --------------------------------------------------------------------------
// DeckSlideTemplate
// --------------------------------------------------------------------------

export function DeckSlideTemplate(props: DeckSlideTemplateProps) {
  switch (props.slide) {
    case 'cover':
      return <DeckCoverSlide {...props} />;
    case 'headline':
      return <DeckHeadlineSlide {...props} />;
    case 'wasters':
      return <DeckWastersSlide {...props} />;
  }
}

function DeckCoverSlide({ org, renderedAt }: DeckSlideTemplateProps) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        background: PANEL_GRADIENT_COVER,
        color: FG_WHITE,
        fontFamily: 'Inter',
        padding: 96,
      }}
    >
      <div style={{ display: 'flex', width: '100%' }}>
        <BrandMark size="large" />
      </div>
      <div style={{ display: 'flex', flex: 1 }} />
      <div
        style={{
          display: 'flex',
          color: ACCENT,
          fontSize: 28,
          fontWeight: 600,
          letterSpacing: 6,
          textTransform: 'uppercase',
          marginBottom: 18,
        }}
      >
        {org}
      </div>
      <div
        style={{
          display: 'flex',
          color: FG_WHITE,
          fontFamily: 'Inter',
          fontWeight: 900,
          fontSize: 132,
          letterSpacing: -3,
          lineHeight: 1.05,
          textShadow: '0 0 36px rgba(34,211,238,0.35)',
        }}
      >
        FinOps Posture Report
      </div>
      <div
        style={{
          display: 'flex',
          marginTop: 24,
          color: FG_MUTED,
          fontSize: 32,
          fontWeight: 500,
        }}
      >
        Rendered {renderedAt}
      </div>
      <div style={{ display: 'flex', flex: 1 }} />
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          width: '100%',
        }}
      >
        <div
          style={{
            display: 'flex',
            color: FG_DIM,
            fontSize: 22,
            letterSpacing: 2,
            textTransform: 'uppercase',
          }}
        >
          Shift-Left FinOps · Cardinality Edition
        </div>
        <BrandMark size="small" />
      </div>
    </div>
  );
}

function DeckHeadlineSlide({ finopsDebtPerMonth, riskGrade, delta, org }: DeckSlideTemplateProps) {
  const deltaPositive = delta >= 0;
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        background: PANEL_GRADIENT_DANGER,
        color: FG_WHITE,
        fontFamily: 'Inter',
        padding: 96,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          width: '100%',
        }}
      >
        <BrandMark size="large" />
        <div
          style={{
            display: 'flex',
            color: FG_MUTED,
            fontSize: 26,
            fontWeight: 500,
            letterSpacing: 3,
            textTransform: 'uppercase',
          }}
        >
          {org} · Headline
        </div>
      </div>
      <div style={{ display: 'flex', flex: 1 }} />
      <div
        style={{
          display: 'flex',
          color: FG_DIM,
          fontSize: 30,
          fontWeight: 500,
          letterSpacing: 4,
          textTransform: 'uppercase',
          marginBottom: 18,
        }}
      >
        Monthly FinOps Debt
      </div>
      <div
        style={{
          display: 'flex',
          color: DANGER,
          fontWeight: 900,
          fontSize: 220,
          letterSpacing: -6,
          lineHeight: 1,
          textShadow: '0 0 60px rgba(255,26,26,0.55), 0 0 22px rgba(255,26,26,0.85)',
        }}
      >
        {fmtUsd(finopsDebtPerMonth)}
      </div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 32,
          marginTop: 36,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 124,
            height: 124,
            background: DANGER,
            color: FG_WHITE,
            borderRadius: 24,
            fontFamily: 'Inter',
            fontWeight: 900,
            fontSize: 88,
            textShadow: '0 0 30px rgba(255,255,255,0.6)',
          }}
        >
          {riskGrade}
        </div>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-start',
          }}
        >
          <div
            style={{
              display: 'flex',
              color: FG_MUTED,
              fontSize: 28,
              fontWeight: 500,
              letterSpacing: 2,
              textTransform: 'uppercase',
            }}
          >
            Risk Grade
          </div>
          <div
            style={{
              display: 'flex',
              color: deltaPositive ? DANGER : ACCENT,
              fontFamily: 'JetBrains Mono',
              fontSize: 36,
              fontWeight: 700,
              marginTop: 6,
            }}
          >
            {fmtDelta(delta)} vs last scan
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', flex: 1 }} />
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          width: '100%',
        }}
      >
        <div
          style={{
            display: 'flex',
            color: FG_DIM,
            fontSize: 22,
            letterSpacing: 2,
            textTransform: 'uppercase',
          }}
        >
          Source: metricguard scan
        </div>
        <BrandMark size="small" />
      </div>
    </div>
  );
}

function DeckWastersSlide({ topWasters, org }: DeckSlideTemplateProps) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        background: PANEL_GRADIENT_DANGER,
        color: FG_WHITE,
        fontFamily: 'Inter',
        padding: 96,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          width: '100%',
        }}
      >
        <BrandMark size="large" />
        <div
          style={{
            display: 'flex',
            color: FG_MUTED,
            fontSize: 26,
            fontWeight: 500,
            letterSpacing: 3,
            textTransform: 'uppercase',
          }}
        >
          {org} · Top Wasters
        </div>
      </div>
      <div style={{ display: 'flex', height: 32 }} />
      <div
        style={{
          display: 'flex',
          color: FG_WHITE,
          fontWeight: 900,
          fontSize: 80,
          letterSpacing: -2,
          lineHeight: 1,
        }}
      >
        Top 5 Cost Drivers
      </div>
      <div style={{ display: 'flex', height: 28 }} />
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          width: '100%',
          gap: 14,
        }}
      >
        {topWasters.slice(0, 5).map((row) => (
          <div
            key={row.rank}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              width: '100%',
              padding: '20px 28px',
              background: BG_PANEL,
              border: `1px solid ${DANGER_DIM}`,
              borderRadius: 12,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 24,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 56,
                  height: 56,
                  background: DANGER,
                  color: FG_WHITE,
                  borderRadius: 12,
                  fontFamily: 'Inter',
                  fontWeight: 900,
                  fontSize: 30,
                  textShadow: '0 0 14px rgba(255,26,26,0.85)',
                }}
              >
                {`#${row.rank}`}
              </div>
              <div
                style={{
                  display: 'flex',
                  color: FG_WHITE,
                  fontSize: 32,
                  fontWeight: 600,
                }}
              >
                {row.title}
              </div>
            </div>
            <div
              style={{
                display: 'flex',
                color: DANGER,
                fontFamily: 'JetBrains Mono',
                fontSize: 34,
                fontWeight: 700,
                textShadow: '0 0 14px rgba(255,26,26,0.55)',
              }}
            >
              {fmtUsd(row.monthly)}/mo
            </div>
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', flex: 1 }} />
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          width: '100%',
        }}
      >
        <div
          style={{
            display: 'flex',
            color: FG_DIM,
            fontSize: 22,
            letterSpacing: 2,
            textTransform: 'uppercase',
          }}
        >
          Source: metricguard scan
        </div>
        <BrandMark size="small" />
      </div>
    </div>
  );
}
