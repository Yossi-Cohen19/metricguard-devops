'use client';

import { AnimatePresence, motion } from 'motion/react';
import { AUDIENCE_AWARE_FAQ, type FaqAudience, type FaqAudienceBlock } from '@/app/(public)/faq/faq-data';
import { FaqGroup } from '@/components/faq/faq-group';
import { type Audience } from '@/lib/faq/audience';
import { DURATION, EASE } from '@/lib/motion';

const AUDIENCE_BLOCKS: Audience[] = ['developer', 'manager'];

function Block({ block, active }: { block: FaqAudienceBlock; active: boolean }) {
  const inactiveStyle = !active
    ? { visibility: 'hidden' as const, height: 0, overflow: 'hidden' as const, marginTop: 0 }
    : undefined;
  return (
    <section
      data-audience={block.audience}
      aria-hidden={!active}
      aria-label={`${block.audience} FAQ`}
      style={inactiveStyle}
      className="space-y-12"
    >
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
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={current}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -8 }}
        transition={{ duration: DURATION.base, ease: EASE.outQuart }}
        className="space-y-10"
      >
        {AUDIENCE_BLOCKS.map((aud) => (
          <Block
            key={aud}
            block={AUDIENCE_AWARE_FAQ[aud as FaqAudience]}
            active={aud === current}
          />
        ))}
      </motion.div>
    </AnimatePresence>
  );
}
