import Link from "next/link";
import { CreditCard, Gauge, KeyRound, PlugZap, Users } from "lucide-react";

const ITEMS = [
  {
    href: "#license-key",
    label: "License",
    helper: "CLI secret and CI snippets",
    icon: KeyRound,
  },
  {
    href: "#billing",
    label: "Billing",
    helper: "Plan, Stripe, webhooks",
    icon: CreditCard,
  },
  {
    href: "#integrations",
    label: "Integrations",
    helper: "Slack and Jira routing",
    icon: PlugZap,
  },
  {
    href: "#scale-profile",
    label: "Scale profile",
    helper: "Estimate assumptions",
    icon: Gauge,
  },
  {
    href: "#roles",
    label: "Roles",
    helper: "Admins and permissions",
    icon: Users,
  },
] as const;

export function SettingsSectionNav() {
  return (
    <nav
      aria-label="Settings sections"
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5"
    >
      {ITEMS.map((item) => {
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            className="group rounded-lg border border-border bg-card/50 p-4 transition-colors hover:border-primary/50 hover:bg-card"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-semibold">{item.label}</span>
              <Icon
                aria-hidden="true"
                className="h-4 w-4 text-muted-foreground transition-colors group-hover:text-primary"
              />
            </div>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              {item.helper}
            </p>
          </Link>
        );
      })}
    </nav>
  );
}
