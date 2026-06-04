import {
  LayoutDashboard,
  AlertTriangle,
  Users,
  ShieldCheck,
  CreditCard,
  Cog,
  Crown,
  Flame,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

// Plan 4 Phase 3 Inc 13 Task 13.9 — cross-page H1 icon-prefix rule.
//
// Every dashboard page H1 gets a 16px lucide icon-prefix. Concentrates the
// icon-to-route mapping in ONE typed union so a future page-rename can't
// silently desync the icon. Pages that previously used PageHeader's icon
// prop (teams, policies) stay as-is — PageHeader and PageH1 are
// complementary surfaces (PageHeader is the full eyebrow + subtitle
// composite; PageH1 is the lighter one-line header used by Findings /
// Settings / Credits / Cost Hotspot / Admin).

export type PageH1Icon =
  | 'overview'
  | 'findings'
  | 'teams'
  | 'policies'
  | 'credits'
  | 'settings'
  | 'admin'
  | 'cost-hotspot';

const ICON_MAP: Record<PageH1Icon, LucideIcon> = {
  overview: LayoutDashboard,
  findings: AlertTriangle,
  teams: Users,
  policies: ShieldCheck,
  credits: CreditCard,
  settings: Cog,
  admin: Crown,
  'cost-hotspot': Flame,
};

export interface PageH1Props {
  icon: PageH1Icon;
  children: React.ReactNode;
  /** Optional className override (defaults to dashboard H1 ramp). */
  className?: string;
}

export function PageH1({ icon, children, className }: PageH1Props) {
  const Icon = ICON_MAP[icon];
  const cls =
    className ??
    'flex items-center gap-2 text-2xl font-bold tracking-tight';
  return (
    <h1 className={cls}>
      <Icon
        size={16}
        aria-hidden="true"
        data-lucide={icon}
        className="shrink-0 text-muted-foreground"
      />
      <span>{children}</span>
    </h1>
  );
}
