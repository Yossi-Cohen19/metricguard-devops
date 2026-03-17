import { cn } from "@/lib/utils";

const severityStyles: Record<string, string> = {
  critical: "bg-red-500/15 text-red-400 border-red-500/25",
  high: "bg-orange-500/15 text-orange-400 border-orange-500/25",
  medium: "bg-yellow-500/15 text-yellow-400 border-yellow-500/25",
  low: "bg-blue-500/15 text-blue-400 border-blue-500/25",
  info: "bg-gray-500/15 text-gray-400 border-gray-500/25",
};

export function SeverityBadge({ severity }: { severity: string }) {
  const normalized = severity.toLowerCase();
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold",
        severityStyles[normalized] || severityStyles.info
      )}
    >
      {severity}
    </span>
  );
}
