import { Badge } from "@/components/ui/badge";

type FlagRowProps = {
  flag: string;
  defaultValue?: string;
  enterpriseOnly?: boolean;
  children: React.ReactNode;
};

export function FlagRow({ flag, defaultValue, enterpriseOnly, children }: FlagRowProps) {
  return (
    <div className="grid grid-cols-1 gap-3 border-b border-border/40 py-4 last:border-b-0 md:grid-cols-[260px_1fr] md:gap-6">
      <div className="space-y-1.5">
        <code className="block break-all rounded-md bg-[#0a0e14] px-2.5 py-1.5 font-mono text-xs text-primary">
          {flag}
        </code>
        <div className="flex flex-wrap items-center gap-1.5">
          {defaultValue && (
            <span className="text-[10px] uppercase tracking-wider text-muted-foreground/70">
              default: <span className="text-foreground/80 normal-case">{defaultValue}</span>
            </span>
          )}
          {enterpriseOnly && (
            <Badge variant="default" className="text-[10px]">
              Enterprise
            </Badge>
          )}
        </div>
      </div>
      <p className="text-sm leading-relaxed text-muted-foreground">{children}</p>
    </div>
  );
}
