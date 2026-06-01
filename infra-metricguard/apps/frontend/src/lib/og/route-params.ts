export const OG_ROUTE_PARAMS = ['landing', 'pricing', 'faq', 'docs'] as const;
export type OgRoute = (typeof OG_ROUTE_PARAMS)[number];
