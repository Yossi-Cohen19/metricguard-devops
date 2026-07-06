"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EnhancedFindingsTable } from "@/components/dashboard/enhanced-findings-table";
import { SprintPlan } from "@/components/dashboard/sprint-plan";
import type { FindingSummary } from "@/lib/api";

interface Props {
  data: FindingSummary[];
  licenseKey?: string;
}

export function FindingsTabs({ data, licenseKey }: Props) {
  return (
      <Tabs defaultValue="table">
        <TabsList className="mb-4 text-slate-700 dark:text-muted-foreground">
        <TabsTrigger value="table">Active Issues</TabsTrigger>
        <TabsTrigger value="sprint">Sprint Plan</TabsTrigger>
      </TabsList>
      <TabsContent value="table">
        <EnhancedFindingsTable data={data} licenseKey={licenseKey} />
      </TabsContent>
      <TabsContent value="sprint">
        <SprintPlan findings={data} />
      </TabsContent>
    </Tabs>
  );
}
