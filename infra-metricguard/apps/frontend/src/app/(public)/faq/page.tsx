import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FaqItem } from "@/components/faq/faq-item";
import { FAQ_CATEGORIES } from "./faq-data";

export const metadata: Metadata = {
  title: "FAQ — MetricGuard",
  description:
    "Common questions about MetricGuard: what cardinality explosions are, how the scanner works, install and CI/CD, pricing and credits, privacy and licensing.",
};

export default function FaqPage() {
  return (
    <>
      <section className="relative overflow-hidden mesh-gradient border-b border-border">
        <div className="mx-auto max-w-5xl px-4 pb-12 pt-16 md:px-6 md:pb-16 md:pt-20">
          <Badge variant="default" className="mb-4">
            FAQ
          </Badge>
          <h1 className="text-4xl font-extrabold tracking-tight md:text-5xl">
            Frequently Asked Questions
          </h1>
          <p className="mt-4 max-w-3xl text-lg text-muted-foreground">
            Short, direct answers to the questions teams actually ask before adopting MetricGuard.
            For flag-by-flag CLI reference,{" "}
            <Link href="/docs" className="text-primary underline-offset-2 hover:underline">
              see the docs
            </Link>
            .
          </p>
        </div>
      </section>

      <div className="mx-auto max-w-5xl px-4 py-12 md:px-6 md:py-16">
        <nav className="mb-12 flex flex-wrap gap-2">
          {FAQ_CATEGORIES.map((cat) => (
            <a
              key={cat.id}
              href={`#${cat.id}`}
              className="rounded-full border border-border/60 bg-card/30 px-3.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/5 hover:text-foreground"
            >
              {cat.title}
            </a>
          ))}
        </nav>

        <div className="space-y-16">
          {FAQ_CATEGORIES.map((cat) => (
            <section key={cat.id} id={cat.id} className="scroll-mt-24">
              <header className="mb-6">
                <h2 className="text-2xl font-bold tracking-tight md:text-3xl">{cat.title}</h2>
                <p className="mt-2 text-sm text-muted-foreground md:text-base">
                  {cat.description}
                </p>
              </header>

              <div className="space-y-3">
                {cat.entries.map((entry) => (
                  <FaqItem key={entry.q} question={entry.q}>
                    {entry.a}
                  </FaqItem>
                ))}
              </div>
            </section>
          ))}
        </div>

        <section className="mt-20 rounded-2xl border border-border/50 bg-muted/20 p-8 text-center">
          <h2 className="text-2xl font-bold">Didn&apos;t find what you needed?</h2>
          <p className="mx-auto mt-2 max-w-xl text-sm text-muted-foreground">
            The full CLI reference covers every flag, output format, and integration. Or email
            sales@metricguard.io and a human will get back to you within one business day.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button asChild>
              <Link href="/docs">
                Open the docs
                <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <a href="mailto:sales@metricguard.io">Email sales</a>
            </Button>
          </div>
        </section>
      </div>
    </>
  );
}
