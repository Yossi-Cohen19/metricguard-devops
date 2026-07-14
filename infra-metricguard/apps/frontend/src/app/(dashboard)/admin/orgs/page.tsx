export const dynamic = "force-dynamic";

import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Building2, Search } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AdminState } from "@/components/admin/admin-state";
import { fetchAdminOrgs, type AdminOrgRow } from "@/lib/api";
import { getAdminUserId } from "@/lib/admin-auth";
import { tierLabelForLicenseState } from "@/lib/license/tier";

// P5-ADMIN-004 (Batch B-2): founder customer/org/payer search + list. Also the
// destination every /admin KPI card links to (`/admin/orgs`, `?tier=...`,
// `?filter=past_due`, `?sort=created_at`) — those links 404'd before this page
// existed. Server Component + GET form so search works without client JS, and
// the founder gate is re-checked server-side (same as the other admin pages).

const tierColors: Record<string, string> = {
  pro: "bg-severity-low/20 text-severity-low border-severity-low/30",
  enterprise: "bg-severity-medium/20 text-severity-medium border-severity-medium/30",
  credits: "bg-primary/20 text-primary border-primary/30",
  basic: "bg-primary/20 text-primary border-primary/30",
  free: "bg-muted/50 text-muted-foreground border-border",
};

function firstParam(v: string | string[] | undefined): string {
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
}

interface PageProps {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

export default async function AdminOrgsPage({ searchParams }: PageProps) {
  const userId = await getAdminUserId();
  if (!userId) {
    notFound();
  }

  const sp = await searchParams;
  const q = firstParam(sp.q).trim();
  const tier = firstParam(sp.tier);
  const filter = firstParam(sp.filter);

  let orgs: AdminOrgRow[] = [];
  let loadError = false;
  try {
    orgs = await fetchAdminOrgs(userId, { q, tier, filter });
  } catch {
    loadError = true;
  }

  const activeFilterLabel = tier
    ? `tier: ${tier}`
    : filter
      ? `filter: ${filter}`
      : null;

  return (
    <div className="space-y-6">
      <Link
        href="/admin"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
        Back to admin
      </Link>

      <div>
        <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
          <Building2 aria-hidden="true" className="h-6 w-6" />
          Organisations
        </h1>
        <p className="text-sm text-muted-foreground">
          Search customers by org id, name, or license key.
        </p>
      </div>

      {/* Search — GET form so it works without client JS. tier/filter are
          carried through hidden inputs so a search refines the active filter. */}
      <form method="get" className="flex flex-col gap-2 sm:flex-row">
        <label className="relative block flex-1">
          <span className="sr-only">Search organisations</span>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="search"
            name="q"
            defaultValue={q}
            placeholder="org id, name, or license key"
            className="w-full rounded-lg border border-border/60 bg-background/60 py-2 pl-9 pr-3 text-sm"
          />
        </label>
        {tier && <input type="hidden" name="tier" value={tier} />}
        {filter && <input type="hidden" name="filter" value={filter} />}
        <Button type="submit" className="sm:w-auto">Search</Button>
      </form>

      {activeFilterLabel && (
        <div className="flex items-center gap-2 text-sm">
          <Badge variant="outline">{activeFilterLabel}</Badge>
          <Link
            href={q ? `/admin/orgs?q=${encodeURIComponent(q)}` : "/admin/orgs"}
            className="text-muted-foreground hover:text-foreground"
          >
            Clear filter
          </Link>
        </div>
      )}

      <Card>
        <CardContent className="p-0">
          {loadError ? (
            <div className="p-4">
              <AdminState title="Could not load organisations" tone="error">
                The admin API did not return the org list. Retry after the API recovers.
              </AdminState>
            </div>
          ) : orgs.length === 0 ? (
            <div className="p-4">
              <AdminState
                title={
                  q || activeFilterLabel
                    ? "No organisations match this search"
                    : "No organisations yet"
                }
              >
                {q || activeFilterLabel
                  ? "Try a different org id, name, license key, tier, or status filter."
                  : "Customer orgs will appear here after provisioning."}
              </AdminState>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-sm">
                <caption className="sr-only">Founder organisation search results</caption>
                <thead>
                  <tr className="border-b border-border text-xs uppercase tracking-wider text-muted-foreground">
                    <th scope="col" className="px-4 py-3 text-left font-medium">
                      Organisation
                    </th>
                    <th scope="col" className="px-4 py-3 text-left font-medium">
                      Status
                    </th>
                    <th scope="col" className="px-4 py-3 text-left font-medium">
                      Tier
                    </th>
                    <th scope="col" className="px-4 py-3 text-right font-medium">
                      Credits
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {orgs.map((o) => (
                    <tr key={o.org_id} className="hover:bg-muted/50">
                      <td className="px-4 py-3">
                        <Link
                          href={`/admin/orgs/${encodeURIComponent(o.org_id)}`}
                          prefetch={false}
                          className="block min-w-0 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span className="block max-w-[24rem] truncate font-medium">
                            {o.org_name}
                          </span>
                          <span className="block max-w-[24rem] truncate font-mono text-xs text-muted-foreground">
                            {o.org_id}
                          </span>
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-2">
                          {!o.active && <Badge variant="secondary">Inactive</Badge>}
                          {o.payment_status === "past_due" && (
                            <Badge variant="destructive">Past due</Badge>
                          )}
                          {o.active && o.payment_status !== "past_due" && (
                            <Badge variant="outline">Active</Badge>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          variant="outline"
                          className={tierColors[o.tier] || tierColors.free}
                        >
                          {tierLabelForLicenseState(o.tier, o.active)}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                        {o.credits} cr
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {orgs.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {orgs.length} result{orgs.length === 1 ? "" : "s"}
          {orgs.length >= 50 ? " (showing first 50 — refine your search)" : ""}
        </p>
      )}
    </div>
  );
}
