import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { CREDIT_BASE_PRICE, ENTERPRISE_MONTHLY_USD } from "@/lib/pricing";

const PAYG_HIGHLIGHTS = [
  "All 22 DFA + 5 SSA engines",
  "Credits never expire",
  "SARIF + JSON + JUnit outputs",
];

const ENTERPRISE_HIGHLIGHTS = [
  "Unlimited scans · CI/CD gates",
  "Live cardinality feedback (Datadog / Prometheus / CW / GCP / Azure)",
  "Slack + Jira routing · CODEOWNERS auto-assign",
  "30-day offline JWT · SOC 2 evidence artifact",
];

export function PricingPreview() {
  return (
    <section id="pricing" className="border-b border-border">
      <div className="mx-auto max-w-5xl px-4 py-20 md:px-6 md:py-28">
        <div className="mb-10 text-center">
          <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">
            $50 catches what $47,000 misses.
          </h2>
          <p className="mt-3 text-muted-foreground">
            Two ways to start. Full feature matrix, ROI calculator, and pricing
            FAQ live on the pricing page.
          </p>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <Card className="glass h-full">
            <CardHeader>
              <CardTitle className="text-lg">Pay-as-you-Go</CardTitle>
              <div className="mt-2 flex items-end gap-1">
                <span className="text-4xl font-bold tabular-nums">${CREDIT_BASE_PRICE}</span>
                <span className="mb-1 text-muted-foreground"> / scan</span>
              </div>
              <CardDescription className="mt-2">
                Run one scan, pay for one scan. Buy more credits to reduce per-scan cost.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2 text-sm text-muted-foreground">
                {PAYG_HIGHLIGHTS.map((h) => (
                  <li key={h} className="flex items-start gap-2">
                    <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                    <span>{h}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <Card className="relative h-full border-primary/50 glow-md">
            <div className="absolute -top-3 right-6">
              <Badge className="bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground">
                MOST POPULAR
              </Badge>
            </div>
            <CardHeader>
              <CardTitle className="text-lg">Enterprise</CardTitle>
              <div className="mt-2 flex items-end gap-1">
                <span className="text-4xl font-bold tabular-nums">${ENTERPRISE_MONTHLY_USD}</span>
                <span className="mb-1 text-muted-foreground"> / month</span>
              </div>
              <CardDescription className="mt-2">
                Unlimited scans, every CI/CD integration, live cardinality feedback.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2 text-sm text-foreground">
                {ENTERPRISE_HIGHLIGHTS.map((h) => (
                  <li key={h} className="flex items-start gap-2">
                    <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <span>{h}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>

        <div className="mt-10 flex justify-center">
          <Button size="lg" variant="outline" asChild>
            <Link href="/pricing">
              Compare full pricing
              <ArrowRight aria-hidden="true" className="ml-1 h-4 w-4" />
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}
