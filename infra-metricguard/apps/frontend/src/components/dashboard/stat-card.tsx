import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";

interface StatCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  icon: LucideIcon;
  trend?: "up" | "down" | "neutral";
}

export function StatCard({ title, value, subtitle, icon: Icon, trend }: StatCardProps) {
  return (
    <div className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-6">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-[hsl(var(--muted-foreground))]">{title}</p>
        <Icon className="h-5 w-5 text-[hsl(var(--muted-foreground))]" />
      </div>
      <p className="mt-2 text-3xl font-bold">{value}</p>
      {subtitle && (
        <p
          className={cn(
            "mt-1 text-xs",
            trend === "up" && "text-[hsl(var(--success))]",
            trend === "down" && "text-[hsl(var(--destructive))]",
            (!trend || trend === "neutral") && "text-[hsl(var(--muted-foreground))]"
          )}
        >
          {subtitle}
        </p>
      )}
    </div>
  );
}
