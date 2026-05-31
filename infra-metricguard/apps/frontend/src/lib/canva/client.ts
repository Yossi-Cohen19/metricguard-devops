export const CANVA_API_BASE = 'https://api.canva.com/rest/v1';

export class CanvaApiError extends Error {
  constructor(public status: number, public body: string) {
    super(`canva api ${status}: ${body}`);
  }
}

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  token_type: 'Bearer';
}

export interface ExchangeInput {
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}

export async function exchangeCodeForToken(input: ExchangeInput): Promise<TokenResponse> {
  const basic = Buffer.from(`${input.clientId}:${input.clientSecret}`).toString('base64');
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: input.code,
    redirect_uri: input.redirectUri,
    code_verifier: input.codeVerifier,
  }).toString();
  const res = await fetch(`${CANVA_API_BASE}/oauth/token`, {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
  });
  if (!res.ok) throw new CanvaApiError(res.status, await res.text());
  return (await res.json()) as TokenResponse;
}

export interface CreateDesignInput {
  accessToken: string;
  designType: { type: 'preset'; name: 'doc' | 'presentation' | 'square_post' | 'instagram_story' };
  title: string;
  assetId: string;
}

export interface CreateDesignResult {
  id: string;
  edit_url: string;
}

export async function createDesign(input: CreateDesignInput): Promise<CreateDesignResult> {
  const res = await fetch(`${CANVA_API_BASE}/designs`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${input.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      design_type: input.designType,
      title: input.title,
      asset_id: input.assetId,
    }),
  });
  if (!res.ok) throw new CanvaApiError(res.status, await res.text());
  const json = (await res.json()) as { design: { id: string; urls: { edit_url: string } } };
  return { id: json.design.id, edit_url: json.design.urls.edit_url };
}

export interface UploadAssetInput {
  accessToken: string;
  name: string;
  bytes: Uint8Array;
}

export interface UploadAssetResult {
  id: string;
}

export async function uploadAsset(input: UploadAssetInput): Promise<UploadAssetResult> {
  const nameB64 = Buffer.from(input.name, 'utf-8').toString('base64');
  const res = await fetch(`${CANVA_API_BASE}/asset-uploads`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${input.accessToken}`,
      'Content-Type': 'application/octet-stream',
      'Asset-Upload-Metadata': JSON.stringify({ name_base64: nameB64 }),
    },
    body: input.bytes as BodyInit,
  });
  if (!res.ok) throw new CanvaApiError(res.status, await res.text());
  const json = (await res.json()) as { job: { asset: { id: string } } };
  return { id: json.job.asset.id };
}
