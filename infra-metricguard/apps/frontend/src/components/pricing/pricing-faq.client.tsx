'use client';

import { useEffect, useMemo, useState } from 'react';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import type { PricingFaqItem } from '@/app/(public)/pricing/_data/pricing-faq';

export interface PricingFaqProps {
  items: readonly PricingFaqItem[];
}

export function PricingFaq({ items }: PricingFaqProps) {
  const [open, setOpen] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const hash = window.location.hash.replace(/^#/, '');
    if (hash && items.some((i) => i.id === hash)) setOpen(hash);
  }, [items]);

  const jsonLd = useMemo(
    () => ({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: items.map((i) => ({
        '@type': 'Question',
        name: i.question,
        acceptedAnswer: { '@type': 'Answer', text: i.answer },
      })),
    }),
    [items],
  );

  const onValueChange = (value: string) => {
    setOpen(value || undefined);
    if (value) {
      if (typeof window !== 'undefined') history.replaceState(null, '', `#${value}`);
    }
  };

  return (
    <section id="pricing-faq" aria-labelledby="pricing-faq-heading" className="mx-auto w-full max-w-3xl px-4 py-20">
      <h2 id="pricing-faq-heading" className="text-balance text-3xl font-bold tracking-tight md:text-4xl">
        Pricing questions
      </h2>
      <p className="mt-3 text-muted-foreground">
        The 8 things buyers ask first. For deeper answers, see the{' '}
        <a href="/faq" className="underline-offset-4 hover:underline">full FAQ</a>.
      </p>
      <Accordion type="single" collapsible value={open} onValueChange={onValueChange} className="mt-8">
        {items.map((item) => (
          <AccordionItem key={item.id} value={item.id} id={item.id}>
            <AccordionTrigger>{item.question}</AccordionTrigger>
            <AccordionContent>
              {item.answer}
              {item.link && (
                <a
                  href={item.link.href}
                  className="mt-3 block font-medium underline-offset-4 hover:underline"
                >
                  {item.link.label}
                </a>
              )}
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
    </section>
  );
}
