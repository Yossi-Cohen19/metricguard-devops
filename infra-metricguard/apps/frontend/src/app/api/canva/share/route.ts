import { NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { loadToken } from '@/lib/canva/token-store';
import { createDesign, uploadAsset } from '@/lib/canva/client';
import { recordExport } from '@/lib/canva/rate-limit';
import {
  buildShareCardPayload,
  buildDeckPayload,
  type FindingCardInput,
  type DeckInput,
  type SizeKey,
} from '@/lib/canva/design-builder';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface CardBody { kind: 'card'; size: SizeKey; finding: FindingCardInput }
interface DeckBody { kind: 'deck'; deck: Omit<DeckInput, 'seedAssetIds'> }
type ShareBody = CardBody | DeckBody;

type CanvaDesignType = { type: 'preset'; name: 'doc' | 'presentation' | 'square_post' | 'instagram_story' };

function originOf(req: Request): string {
  const u = new URL(req.url);
  return `${u.protocol}//${u.host}`;
}

async function seedPngBytes(req: Request, path: string): Promise<Uint8Array> {
  const res = await fetch(`${originOf(req)}${path}`);
  if (!res.ok) throw new Error(`og seed failed ${res.status} ${path}`);
  return new Uint8Array(await res.arrayBuffer());
}

export async function POST(req: Request): Promise<Response> {
  const { orgId } = await auth();
  if (!orgId) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const token = await loadToken(orgId);
  if (!token) return NextResponse.json({ error: 'canva not connected for this organization' }, { status: 402 });

  // rank=68: validate the body BEFORE burning a rate-limit slot. A
  // malformed POST used to consume one of the 24h export slots even
  // though it returned 400, which let a noisy client lock the org out
  // of legitimate shares. Narrow {kind} and per-variant fields here;
  // upstream Canva API handles deeper validation.
  let body: ShareBody;
  try {
    const raw = (await req.json()) as { kind?: string; size?: unknown; finding?: { ruleId?: string }; deck?: unknown };
    if (raw.kind !== 'card' && raw.kind !== 'deck') {
      return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
    }
    if (raw.kind === 'card') {
      if (!raw.finding?.ruleId || typeof raw.size !== 'string') {
        return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
      }
    } else if (!raw.deck) {
      return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
    }
    body = raw as ShareBody;
  } catch {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  }

  const rl = await recordExport(orgId);
  if (rl.blocked) return NextResponse.json({ error: 'canva 24h export cap reached', cap: rl.cap }, { status: 429 });

  if (body.kind === 'card') {
    const variant = body.size;
    const png = await seedPngBytes(req, `/api/og/share-card/${variant}`);
    const asset = await uploadAsset({ accessToken: token.accessToken, name: `mg-${body.finding.ruleId}.png`, bytes: png });
    const payload = buildShareCardPayload({ finding: body.finding, assetId: asset.id, size: body.size });
    const d = await createDesign({
      accessToken: token.accessToken,
      designType: payload.design_type as unknown as CanvaDesignType,
      title: payload.title,
      assetId: payload.asset_id,
    });
    return NextResponse.json({ edit_url: d.edit_url, design_id: d.id, rate_limit: rl });
  }

  const [cover, headline, wasters] = await Promise.all([
    seedPngBytes(req, '/api/og/deck-slide/cover'),
    seedPngBytes(req, '/api/og/deck-slide/headline'),
    seedPngBytes(req, '/api/og/deck-slide/wasters'),
  ]);
  const a1 = await uploadAsset({ accessToken: token.accessToken, name: 'mg-deck-cover.png', bytes: cover });
  const a2 = await uploadAsset({ accessToken: token.accessToken, name: 'mg-deck-headline.png', bytes: headline });
  const a3 = await uploadAsset({ accessToken: token.accessToken, name: 'mg-deck-wasters.png', bytes: wasters });
  const payload = buildDeckPayload({ ...body.deck, seedAssetIds: { cover: a1.id, headline: a2.id, wasters: a3.id } });
  const d = await createDesign({
    accessToken: token.accessToken,
    designType: payload.design_type,
    title: payload.title,
    assetId: a1.id,
  });
  return NextResponse.json({ edit_url: d.edit_url, design_id: d.id, rate_limit: rl });
}
