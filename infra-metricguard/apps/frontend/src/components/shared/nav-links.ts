export type NavLink = {
  label: string;
  href: string;
};

export const SITE_NAV_LINKS: NavLink[] = [
  { label: 'Product', href: '/#features' },
  { label: 'Pricing', href: '/pricing' },
  { label: 'Docs', href: '/docs' },
  { label: 'FAQ', href: '/faq' },
];
