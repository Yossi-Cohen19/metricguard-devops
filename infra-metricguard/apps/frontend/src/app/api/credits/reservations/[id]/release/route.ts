import { NextResponse } from 'next/server';
import { releaseReservation } from '@/lib/credits/api';

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    return NextResponse.json(await releaseReservation(id));
  } catch (e) {
    return NextResponse.json({ released: false, error: (e as Error).message }, { status: 502 });
  }
}
