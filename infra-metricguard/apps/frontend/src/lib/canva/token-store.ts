import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export interface StoredCanvaToken {
  orgId: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

function key(): Buffer {
  const hex = process.env.CANVA_TOKEN_ENC_KEY;
  if (!hex || hex.length !== 64) throw new Error('CANVA_TOKEN_ENC_KEY must be 32 bytes hex');
  return Buffer.from(hex, 'hex');
}

export function encryptToken(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf-8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('base64'), ct.toString('base64'), tag.toString('base64')].join('.');
}

export function decryptToken(packed: string): string {
  const [ivB, ctB, tagB] = packed.split('.');
  const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(ivB, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(ctB, 'base64')), decipher.final()]).toString('utf-8');
}

export async function saveToken(tok: StoredCanvaToken): Promise<void> {
  const backend = process.env.MG_BACKEND_URL || 'http://api.metricguard.local';
  await fetch(`${backend}/api/v1/integrations/canva`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-internal-auth': process.env.MG_INTERNAL_AUTH || '' },
    body: JSON.stringify({
      org_id: tok.orgId,
      access_token_enc: encryptToken(tok.accessToken),
      refresh_token_enc: encryptToken(tok.refreshToken),
      expires_at: tok.expiresAt,
    }),
  });
}

export async function loadToken(orgId: string): Promise<StoredCanvaToken | null> {
  const backend = process.env.MG_BACKEND_URL || 'http://api.metricguard.local';
  const res = await fetch(`${backend}/api/v1/integrations/canva?org_id=${encodeURIComponent(orgId)}`, {
    headers: { 'x-internal-auth': process.env.MG_INTERNAL_AUTH || '' },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`canva token fetch ${res.status}`);
  const row = (await res.json()) as { access_token_enc: string; refresh_token_enc: string; expires_at: number };
  return {
    orgId,
    accessToken: decryptToken(row.access_token_enc),
    refreshToken: decryptToken(row.refresh_token_enc),
    expiresAt: row.expires_at,
  };
}
