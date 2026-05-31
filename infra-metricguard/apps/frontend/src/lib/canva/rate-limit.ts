export const CANVA_24H_CAP = 5000;
export const CANVA_ALERT_AT = 0.8 * CANVA_24H_CAP;

export interface RateLimitResult {
  used: number;
  cap: number;
  alerted: boolean;
  blocked?: boolean;
}

export async function recordExport(orgId: string): Promise<RateLimitResult> {
  const backend = process.env.MG_BACKEND_URL || 'http://api.metricguard.local';
  const res = await fetch(`${backend}/api/v1/integrations/canva/exports`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-auth': process.env.MG_INTERNAL_AUTH || '' },
    body: JSON.stringify({ org_id: orgId }),
  });
  if (!res.ok) {
    return { used: 0, cap: CANVA_24H_CAP, alerted: false };
  }
  const { used } = (await res.json()) as { used: number };
  const alerted = used >= CANVA_ALERT_AT;
  const blocked = used >= CANVA_24H_CAP;
  if (alerted && !blocked) {
    void fetch(`${backend}/api/v1/integrations/canva/alert`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-auth': process.env.MG_INTERNAL_AUTH || '' },
      body: JSON.stringify({ org_id: orgId, used, cap: CANVA_24H_CAP }),
    }).catch(() => {});
  }
  return { used, cap: CANVA_24H_CAP, alerted, blocked };
}
