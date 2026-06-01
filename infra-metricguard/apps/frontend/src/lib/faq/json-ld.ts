import { AUDIENCE_AWARE_FAQ, type FaqAudienceBlock } from '@/app/(public)/faq/faq-data';

export type FaqJsonLd = {
  '@context': 'https://schema.org';
  '@type': 'FAQPage';
  mainEntity: Array<{
    '@type': 'Question';
    name: string;
    acceptedAnswer: { '@type': 'Answer'; text: string };
  }>;
};

function blockToQuestions(block: FaqAudienceBlock): FaqJsonLd['mainEntity'] {
  return block.groups.flatMap((g) =>
    g.entries.map((e) => ({
      '@type': 'Question' as const,
      name: e.q,
      acceptedAnswer: { '@type': 'Answer' as const, text: e.a },
    })),
  );
}

export function buildFaqJsonLd(): FaqJsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [
      ...blockToQuestions(AUDIENCE_AWARE_FAQ.shared),
      ...blockToQuestions(AUDIENCE_AWARE_FAQ.developer),
      ...blockToQuestions(AUDIENCE_AWARE_FAQ.manager),
    ],
  };
}
