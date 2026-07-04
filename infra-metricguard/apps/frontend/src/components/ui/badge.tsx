import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary: "border-transparent bg-secondary text-secondary-foreground",
        destructive: "border-transparent bg-destructive text-destructive-foreground",
        outline: "text-foreground",
        critical: "border-severity-critical/25 bg-severity-critical/15 text-red-700 dark:text-red-300",
        high: "border-severity-high/25 bg-severity-high/15 text-orange-800 dark:text-severity-high",
        medium: "border-severity-medium/25 bg-severity-medium/15 text-amber-800 dark:text-severity-medium",
        low: "border-severity-low/25 bg-severity-low/15 text-severity-low",
        info: "border-severity-info/25 bg-severity-info/15 text-severity-info",
        success: "border-severity-resolved/25 bg-severity-resolved/15 text-severity-resolved",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
