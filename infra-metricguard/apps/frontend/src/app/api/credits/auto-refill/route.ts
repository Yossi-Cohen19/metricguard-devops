import { NextResponse } from 'next/server';
import { fetchAutoRefill, updateAutoRefill } from '@/lib/credits/api';

export async function GET() {
  try { return NextResponse.json(await fetchAutoRefill()); }
  catch (e) {
    const msg = (e as Error).message;
    if (msg === 'no_license') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}

export async function PATCH(req: Request) {
  try {
    const body = await req.json();
    return NextResponse.json(await updateAutoRefill(body));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
