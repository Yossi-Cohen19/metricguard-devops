import { FaqItem } from '@/components/faq/faq-item';
import type { FaqSubGroup } from '@/app/(public)/faq/faq-data';

export function FaqGroup({ group }: { group: FaqSubGroup }) {
  return (
    <section id={group.id} className="scroll-mt-24">
      <h3 className="mb-4 text-lg font-semibold tracking-tight text-foreground md:text-xl">
        {group.title}
      </h3>
      <div className="space-y-3">
        {group.entries.map((entry) => (
          <div key={entry.id} id={entry.id}>
            <FaqItem question={entry.q}>{entry.a}</FaqItem>
          </div>
        ))}
      </div>
    </section>
  );
}
