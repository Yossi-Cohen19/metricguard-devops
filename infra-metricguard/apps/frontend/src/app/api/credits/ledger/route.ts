import { NextResponse } from 'next/server';
import { fetchLedger } from '@/lib/credits/api';

export async function GET() {
  try {
    return NextResponse.json(await fetchLedger());
  } catch (e) {
    const msg = (e as Error).message;
    if (msg === 'no_license') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
