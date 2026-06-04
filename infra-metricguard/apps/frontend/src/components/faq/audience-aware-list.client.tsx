'use client';

import { AnimatePresence, motion } from 'motion/react';
import { AUDIENCE_AWARE_FAQ, type FaqAudience, type FaqAudienceBlock } from '@/app/(public)/faq/faq-data';
import { FaqGroup } from '@/components/faq/faq-group';
import { type Audience } from '@/lib/faq/audience';
import { DURATION, EASE } from '@/lib/motion';

// Task 5.7: shared block joins the lens system. Audience → block-key mapping:
//   'everyone'  → 'shared'    (was the always-visible "Start here" header on page.tsx)
//   'developer' → 'developer'
//   'manager'   → 'manager'
// All three blocks render in DOM regardless of current (Spec §6.2 SEO discipline);
// inactive blocks use visibility:hidden + height:0 (NEVER display:none).
const AUDIENCE_TO_BLOCK: Record<Audience, FaqAudience> = {
  everyone: 'shared',
  developer: 'developer',
  manager: 'manager',
};
const BLOCK_ORDER: FaqAudience[] = ['shared', 'developer', 'manager'];

function Block({ block, active }: { block: FaqAudienceBlock; active: boolean }) {
  const inactiveStyle = !active
    ? { visibility: 'hidden' as const, height: 0, overflow: 'hidden' as const, marginTop: 0 }
    : undefined;
  // Inc 3 Task 3.6 — Spec §6.4: clarify the shared "For everyone" block is
  // visible to every audience by stamping a muted eyebrow above its heading.
  // Closes "GAP 4 — Shared block reads as missing third toggle state".
  const isShared = block.audience === 'shared';
  return (
    <section
      data-audience={block.audience}
      aria-hidden={!active}
      aria-label={`${block.audience} FAQ`}
      style={inactiveStyle}
      className="space-y-12"
    >
      {isShared && (
        <div
          data-testid="faq-shared-eyebrow"
          className="text-xs uppercase tracking-widest text-muted-foreground"
        >
          Common questions — visible to both audiences
        </div>
      )}
      <h2 className="text-2xl font-bold tracking-tight text-foreground md:text-3xl">
        {block.label}
      </h2>
      {block.groups.map((g) => (
        <FaqGroup key={g.id} group={g} />
      ))}
    </section>
  );
}

export function AudienceAwareList({ current }: { current: Audience }) {
  const activeBlock = AUDIENCE_TO_BLOCK[current];
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={current}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -8 }}
        transition={{ duration: DURATION.base, ease: EASE.outQuart }}
        // Inc 3 Task 3.5: space-y-10 rhythm preserved.
        className="space-y-10"
      >
        {BLOCK_ORDER.map((aud) => (
          <Block
            key={aud}
            block={AUDIENCE_AWARE_FAQ[aud]}
            active={aud === activeBlock}
          />
        ))}
      </motion.div>
    </AnimatePresence>
  );
}
