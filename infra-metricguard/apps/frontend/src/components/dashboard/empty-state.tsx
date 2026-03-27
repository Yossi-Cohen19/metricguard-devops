"use client";

import { FileSearch, Shield, ShieldCheck, Users } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

const icons = {
  findings: FileSearch,
  overview: Shield,
  policies: ShieldCheck,
  teams: Users,
} as const;

interface EmptyStateProps {
  type: keyof typeof icons;
  title: string;
  description: string;
}

export function EmptyState({ type, title, description }: EmptyStateProps) {
  const Icon = icons[type];
  return (
    <Card className="border-dashed">
      <CardContent className="flex flex-col items-center justify-center py-16 text-center">
        <div className="rounded-full bg-muted p-4 mb-4">
          <Icon className="h-8 w-8 text-muted-foreground" />
        </div>
        <h3 className="text-lg font-semibold">{title}</h3>
        <p className="mt-2 max-w-sm text-sm text-muted-foreground">{description}</p>
        <p className="mt-4 text-xs text-muted-foreground">
          Upload your first scan with: <code className="bg-muted px-1.5 py-0.5 rounded font-mono">metricguard scan . --format sarif</code>
        </p>
      </CardContent>
    </Card>
  );
}
