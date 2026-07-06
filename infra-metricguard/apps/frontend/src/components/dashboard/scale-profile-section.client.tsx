"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";

import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  IMPACT_ARCHETYPE_DEFAULTS,
  effectiveArchetypeCardinality,
  type OrgScaleProfile,
} from "@/lib/impact-methodology";

type Props = {
  isAdmin: boolean;
};

type FieldKey = "registered_users" | "tenants" | "daily_requests" | "fleet_size" | "distinct_routes";

const FRIENDLY_FIELDS: Array<{ key: FieldKey; label: string; helper: string; placeholder: string }> = [
  {
    key: "registered_users",
    label: "Registered users",
    helper: "user_id, email, session, device",
    placeholder: "100000",
  },
  {
    key: "tenants",
    label: "Tenants",
    helper: "tenant_id, org_id, workspace_id",
    placeholder: "10000",
  },
  {
    key: "daily_requests",
    label: "Daily requests",
    helper: "request_id, trace_id, uuid",
    placeholder: "1000000",
  },
  {
    key: "fleet_size",
    label: "Fleet size",
    helper: "hostname, pod, container",
    placeholder: "5000",
  },
  {
    key: "distinct_routes",
    label: "Distinct routes",
    helper: "url_path, endpoint, route",
    placeholder: "50000",
  },
];

function emptyInputs(): Record<FieldKey, string> {
  return {
    registered_users: "",
    tenants: "",
    daily_requests: "",
    fleet_size: "",
    distinct_routes: "",
  };
}

function formatValue(value: number): string {
  return value > 0 ? value.toLocaleString("en-US") : "Unset";
}

function parsePositiveInt(raw: string, label: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`${label} must be a positive integer.`);
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${label} must be a positive integer.`);
  }
  return value;
}

function profileToInputs(profile: OrgScaleProfile): Record<FieldKey, string> {
  const out = emptyInputs();
  for (const field of FRIENDLY_FIELDS) {
    const value = profile[field.key];
    out[field.key] = typeof value === "number" && value > 0 ? String(value) : "";
  }
  return out;
}

function profileFromInputs(
  inputs: Record<FieldKey, string>,
  overrides: Record<string, string>,
): OrgScaleProfile {
  const profile: OrgScaleProfile = {};
  for (const field of FRIENDLY_FIELDS) {
    const value = parsePositiveInt(inputs[field.key], field.label);
    if (value !== undefined) {
      profile[field.key] = value;
    }
  }
  const archetype_overrides: Record<string, number> = {};
  for (const row of IMPACT_ARCHETYPE_DEFAULTS) {
    const value = parsePositiveInt(overrides[row.archetype] ?? "", row.label);
    if (value !== undefined) {
      archetype_overrides[row.archetype] = value;
    }
  }
  if (Object.keys(archetype_overrides).length > 0) {
    profile.archetype_overrides = archetype_overrides;
  }
  return profile;
}

function overrideInputs(profile: OrgScaleProfile): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of IMPACT_ARCHETYPE_DEFAULTS) {
    const value = profile.archetype_overrides?.[row.archetype];
    out[row.archetype] = typeof value === "number" && value > 0 ? String(value) : "";
  }
  return out;
}

function SourceBadge({ source }: { source: "default" | "derived" | "override" }) {
  if (source === "override") {
    return <Badge variant="outline" className="border-primary/30 bg-primary/10 text-primary">Overridden</Badge>;
  }
  if (source === "derived") {
    return <Badge variant="outline" className="border-success/30 bg-success/10 text-success">Derived</Badge>;
  }
  return <Badge variant="outline" className="bg-muted/35 text-muted-foreground">Default</Badge>;
}

export function ScaleProfileSection({ isAdmin }: Props) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [inputs, setInputs] = useState<Record<FieldKey, string>>(emptyInputs);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [updatedBy, setUpdatedBy] = useState<string>("");
  const [updatedAt, setUpdatedAt] = useState<string>("");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/proxy/org/settings", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
          throw new Error(err.error || `HTTP ${res.status}`);
        }
        return res.json();
      })
      .then((data: { scale_profile?: OrgScaleProfile; updated_by?: string; updated_at?: string }) => {
        if (cancelled) return;
        const profile = data.scale_profile ?? {};
        setInputs(profileToInputs(profile));
        setOverrides(overrideInputs(profile));
        setUpdatedBy(data.updated_by ?? "");
        setUpdatedAt(data.updated_at ?? "");
      })
      .catch((err: Error) => {
        if (!cancelled) toast.error(`Failed to load scale profile: ${err.message}`);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const draftProfile = useMemo(() => {
    try {
      return profileFromInputs(inputs, overrides);
    } catch {
      return {};
    }
  }, [inputs, overrides]);

  async function save() {
    if (!isAdmin) return;
    let scaleProfile: OrgScaleProfile;
    try {
      scaleProfile = profileFromInputs(inputs, overrides);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Invalid scale profile");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/proxy/org/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scale_profile: scaleProfile }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      const data = await res.json();
      const saved = data.scale_profile ?? {};
      setInputs(profileToInputs(saved));
      setOverrides(overrideInputs(saved));
      setUpdatedBy(data.updated_by ?? "");
      setUpdatedAt(data.updated_at ?? "");
      toast.success("Scale profile saved");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Scale profile save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="border-border/80 bg-card/70 shadow-[0_18px_80px_rgba(15,23,42,0.16)] backdrop-blur">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base">Scale profile</CardTitle>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              Used to size cost estimates. Leave blank for MetricGuard mid-market defaults. Live telemetry always overrides.
            </p>
          </div>
          <div className="text-right text-xs text-muted-foreground">
            {updatedAt ? (
              <p>
                Updated {new Date(updatedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                {updatedBy ? ` by ${updatedBy}` : ""}
              </p>
            ) : (
              <p>Default estimates active</p>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
            Loading scale profile
          </div>
        ) : (
          <>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
              {FRIENDLY_FIELDS.map((field) => (
                <label key={field.key} className="rounded-lg border border-border/80 bg-background/55 p-3">
                  <span className="text-sm font-medium">{field.label}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">{field.helper}</span>
                  <input
                    className="mt-3 h-10 w-full rounded-md border border-border bg-background px-3 font-mono text-sm tabular-nums outline-none transition-colors focus:border-primary disabled:cursor-not-allowed disabled:opacity-60"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    placeholder={field.placeholder}
                    value={inputs[field.key]}
                    disabled={!isAdmin || saving}
                    onChange={(event) => setInputs((prev) => ({ ...prev, [field.key]: event.target.value }))}
                  />
                </label>
              ))}
            </div>

            <Accordion type="single" collapsible className="rounded-lg border border-border/80 px-4">
              <AccordionItem value="advanced" className="border-0">
                <AccordionTrigger className="text-sm">Advanced: per-archetype overrides</AccordionTrigger>
                <AccordionContent>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] text-left text-xs">
                      <thead className="text-muted-foreground">
                        <tr className="border-b">
                          <th className="py-2 pr-3 font-medium">Archetype</th>
                          <th className="py-2 pr-3 font-medium">Effective value</th>
                          <th className="py-2 pr-3 font-medium">Source</th>
                          <th className="py-2 pr-3 font-medium">Description</th>
                          <th className="py-2 font-medium">Override</th>
                        </tr>
                      </thead>
                      <tbody>
                        {IMPACT_ARCHETYPE_DEFAULTS.map((row) => {
                          const effective = effectiveArchetypeCardinality(row.archetype, draftProfile);
                          return (
                            <tr key={row.archetype} className="border-b last:border-0">
                              <td className="py-2 pr-3">
                                <div className="font-medium text-foreground">{row.label}</div>
                                <code className="font-mono text-[11px] text-muted-foreground">{row.archetype}</code>
                              </td>
                              <td className="py-2 pr-3 font-mono tabular-nums text-foreground">
                                {formatValue(effective.value)}
                              </td>
                              <td className="py-2 pr-3">
                                <div className="flex flex-col items-start gap-1">
                                  <SourceBadge source={effective.source} />
                                  <span className="text-[11px] text-muted-foreground">{effective.label}</span>
                                </div>
                              </td>
                              <td className="py-2 pr-3 text-muted-foreground">{row.rationale}</td>
                              <td className="py-2">
                                <input
                                  aria-label={`${row.label} override`}
                                  className="h-9 w-32 rounded-md border border-border bg-background px-2 font-mono text-xs tabular-nums outline-none transition-colors focus:border-primary disabled:cursor-not-allowed disabled:opacity-60"
                                  inputMode="numeric"
                                  pattern="[0-9]*"
                                  placeholder={String(row.assumedCardinality)}
                                  value={overrides[row.archetype] ?? ""}
                                  disabled={!isAdmin || saving}
                                  onChange={(event) => setOverrides((prev) => ({
                                    ...prev,
                                    [row.archetype]: event.target.value,
                                  }))}
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </AccordionContent>
              </AccordionItem>
            </Accordion>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                {isAdmin ? "Admins can save org-wide estimate assumptions." : "Only org admins can change scale assumptions."}
              </p>
              <Button type="button" onClick={save} disabled={!isAdmin || saving} className="gap-2">
                {saving ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Save aria-hidden="true" className="h-4 w-4" />}
                Save scale profile
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
