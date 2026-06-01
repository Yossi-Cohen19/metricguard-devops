import type { ReactNode } from "react";

export type EnvVar = { name: string; note?: string };

export type LiveApiVendor = {
  id: "datadog" | "prometheus" | "aws" | "gcp" | "azure";
  label: string;
  envVars: EnvVar[];
  outboundUrl: string;
  curl: string;
  notes?: ReactNode;
};

export const LIVE_API_VENDORS: LiveApiVendor[] = [
  {
    id: "datadog",
    label: "Datadog",
    envVars: [
      { name: "MG_DD_ENABLED" }, { name: "MG_DD_API_KEY" },
      { name: "MG_DD_APP_KEY" }, { name: "MG_DD_SITE" },
    ],
    outboundUrl: "https://api.{site}/api/v2/metrics/…",
    curl: "curl -sH \"DD-API-KEY: $MG_DD_API_KEY\" -H \"DD-APPLICATION-KEY: $MG_DD_APP_KEY\" \"https://api.$MG_DD_SITE/api/v2/metrics/active?from=$(date -v-1d +%s)\"",
  },
  {
    id: "prometheus",
    label: "Prometheus",
    envVars: [
      { name: "MG_PROM_ENABLED" }, { name: "MG_PROM_URL" },
      { name: "MG_PROM_TOKEN", note: "or MG_PROM_BASIC_AUTH" },
    ],
    outboundUrl: "{MG_PROM_URL}/api/v1/query",
    curl: "curl -sH \"Authorization: Bearer $MG_PROM_TOKEN\" \"$MG_PROM_URL/api/v1/query?query=up\"",
  },
  {
    id: "aws",
    label: "AWS CloudWatch",
    envVars: [
      { name: "MG_AWS_ENABLED" }, { name: "AWS_ACCESS_KEY_ID" },
      { name: "AWS_SECRET_ACCESS_KEY" },
      { name: "MG_AWS_COST_EXPLORER_ENABLED", note: "chargeback, metered $0.01/query" },
    ],
    outboundUrl: "https://monitoring.{region}.amazonaws.com",
    curl: "curl -s \"https://monitoring.$AWS_REGION.amazonaws.com/?Action=ListMetrics&MaxRecords=1\" --aws-sigv4 \"aws:amz:$AWS_REGION:cloudwatch\" --user \"$AWS_ACCESS_KEY_ID:$AWS_SECRET_ACCESS_KEY\"",
  },
  {
    id: "gcp",
    label: "GCP Cloud Monitoring",
    envVars: [
      { name: "MG_GCP_ENABLED" }, { name: "GOOGLE_APPLICATION_CREDENTIALS" },
      { name: "MG_GCP_PROJECT_ID", note: "optional" },
    ],
    outboundUrl: "https://monitoring.googleapis.com/v3/projects/…",
    curl: "curl -sH \"Authorization: Bearer $(gcloud auth application-default print-access-token)\" \"https://monitoring.googleapis.com/v3/projects/$MG_GCP_PROJECT_ID/metricDescriptors?pageSize=1\"",
  },
  {
    id: "azure",
    label: "Azure Monitor",
    envVars: [
      { name: "MG_AZ_ENABLED" }, { name: "AZURE_TENANT_ID" },
      { name: "AZURE_CLIENT_ID" }, { name: "AZURE_CLIENT_SECRET" },
      { name: "AZURE_SUBSCRIPTION_ID" }, { name: "MG_AZ_RESOURCE_URI" },
      { name: "MG_AZ_RATE" },
    ],
    outboundUrl: "https://management.azure.com{resource}/…/metrics",
    curl: "curl -sH \"Authorization: Bearer $AZ_TOKEN\" \"https://management.azure.com$MG_AZ_RESOURCE_URI/providers/microsoft.insights/metrics?api-version=2018-01-01\"",
  },
];
