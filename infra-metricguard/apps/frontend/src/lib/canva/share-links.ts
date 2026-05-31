import { randomBytes } from 'node:crypto';

export const SHARE_LINK_TTL_MS = 30 * 24 * 3600 * 1000;

export interface CreateShareLinkInput {
  orgId: string;
  kind: 'card' | 'deck';
  payloadUrl: string;
}

export interface ShareLink {
  token: string;
  expiresAt: number;
}

export interface ResolvedShareLink {
  kind: 'card' | 'deck';
  payloadUrl: string;
  expiresAt: number;
  revoked: boolean;
}

export async function createShareLink(input: CreateShareLinkInput): Promise<ShareLink> {
  const token = `tok_${randomBytes(18).toString('hex')}`;
  const expiresAt = Date.now() + SHARE_LINK_TTL_MS;
  const backend = process.env.MG_BACKEND_URL || 'http://api.metricguard.local';
  await fetch(`${backend}/api/v1/share-links`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-auth': process.env.MG_INTERNAL_AUTH || '' },
    body: JSON.stringify({ token, org_id: input.orgId, kind: input.kind, payload_url: input.payloadUrl, expires_at: expiresAt }),
  });
  return { token, expiresAt };
}

export async function resolveShareLink(token: string): Promise<ResolvedShareLink | null> {
  const backend = process.env.MG_BACKEND_URL || 'http://api.metricguard.local';
  const res = await fetch(`${backend}/api/v1/share-links/${encodeURIComponent(token)}`, {
    headers: { 'x-internal-auth': process.env.MG_INTERNAL_AUTH || '' },
  });
  if (res.status === 404) return null;
  if (!res.ok) return null;
  const row = (await res.json()) as { kind: 'card' | 'deck'; payload_url: string; expires_at: number; revoked: boolean };
  if (row.revoked) return null;
  return { kind: row.kind, payloadUrl: row.payload_url, expiresAt: row.expires_at, revoked: row.revoked };
}
