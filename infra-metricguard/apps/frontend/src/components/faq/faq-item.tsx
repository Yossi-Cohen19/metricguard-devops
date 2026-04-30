import { ChevronDown } from "lucide-react";

type FaqItemProps = {
  question: string;
  children: React.ReactNode;
};

export function FaqItem({ question, children }: FaqItemProps) {
  return (
    <details className="group rounded-xl border border-border/60 bg-card/30 transition-colors hover:border-border open:border-primary/40 open:bg-card/50">
      <summary className="flex cursor-pointer list-none items-start justify-between gap-4 px-5 py-4 [&::-webkit-details-marker]:hidden">
        <span className="text-base font-medium leading-relaxed text-foreground">{question}</span>
        <ChevronDown
          aria-hidden="true"
          className="mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180"
        />
      </summary>
      <div className="border-t border-border/50 px-5 pb-5 pt-4 text-sm leading-relaxed text-muted-foreground">
        {children}
      </div>
    </details>
  );
}
