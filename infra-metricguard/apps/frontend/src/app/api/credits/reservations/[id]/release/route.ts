import { NextResponse } from 'next/server';
import { releaseReservation } from '@/lib/credits/api';

// Audit batch rank=4 — releaseReservation now POSTs to /api/v1/credits/release
// with body {reservation_id: id}; the upstream returns {ok:true} and the lib
// maps it to {released:true} so this proxy keeps a stable envelope shape.
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    const out = await releaseReservation(id);
    return NextResponse.json({ released: out.released });
  } catch (e) {
    return NextResponse.json(
      { released: false, error: (e as Error).message },
      { status: 502 },
    );
  }
}
