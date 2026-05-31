import { describe, it, expect, vi, beforeEach } from 'vitest';
import { exchangeCodeForToken, createDesign, uploadAsset } from '@/lib/canva/client';

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

describe('canva/client', () => {
  it('exchangeCodeForToken posts urlencoded form with Basic auth', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      access_token: 'at_x', refresh_token: 'rt_x', expires_in: 14400, token_type: 'Bearer',
    }), { status: 200, headers: { 'content-type': 'application/json' } }));

    const tok = await exchangeCodeForToken({
      clientId: 'OC-1', clientSecret: 'sec', code: 'c_1',
      redirectUri: 'https://x/cb', codeVerifier: 'v_1',
    });

    expect(tok.access_token).toBe('at_x');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.canva.com/rest/v1/oauth/token');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string,string>)['Authorization']).toMatch(/^Basic /);
    expect((init.headers as Record<string,string>)['Content-Type']).toBe('application/x-www-form-urlencoded');
    const body = init.body as string;
    expect(body).toContain('grant_type=authorization_code');
    expect(body).toContain('code=c_1');
    expect(body).toContain('code_verifier=v_1');
  });

  it('createDesign POSTs /v1/designs with bearer token and returns design id+edit_url', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      design: { id: 'DAF_xyz', urls: { edit_url: 'https://www.canva.com/design/DAF_xyz/edit' } },
    }), { status: 200 }));

    const d = await createDesign({
      accessToken: 'at_x',
      designType: { type: 'preset', name: 'doc' },
      title: 'MG Quick Win',
      assetId: 'Msd59xyz',
    });

    expect(d.id).toBe('DAF_xyz');
    expect(d.edit_url).toBe('https://www.canva.com/design/DAF_xyz/edit');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.canva.com/rest/v1/designs');
    expect((init.headers as Record<string,string>)['Authorization']).toBe('Bearer at_x');
    expect(JSON.parse(init.body as string)).toMatchObject({
      design_type: { type: 'preset', name: 'doc' },
      title: 'MG Quick Win',
      asset_id: 'Msd59xyz',
    });
  });

  it('uploadAsset POSTs binary with Asset-Upload-Metadata header', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      job: { id: 'job_1', status: 'success', asset: { id: 'Msd59xyz' } },
    }), { status: 200 }));

    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const asset = await uploadAsset({ accessToken: 'at_x', name: 'card.png', bytes });
    expect(asset.id).toBe('Msd59xyz');

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.canva.com/rest/v1/asset-uploads');
    expect((init.headers as Record<string,string>)['Asset-Upload-Metadata']).toContain('name_base64');
  });

  it('throws CanvaApiError on non-2xx', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{"message":"bad"}', { status: 429 }));
    await expect(
      createDesign({ accessToken: 'at', designType: { type: 'preset', name: 'doc' }, title: 't', assetId: 'a' }),
    ).rejects.toThrow(/canva api 429/i);
  });
});
