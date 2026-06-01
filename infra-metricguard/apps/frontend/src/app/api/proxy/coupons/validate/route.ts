import { NextResponse } from 'next/server';
import { validateCoupon } from '@/lib/credits/api';

export async function POST(req: Request) {
  try {
    const { code } = await req.json();
    if (typeof code !== 'string' || !code.trim()) {
      return NextResponse.json({ valid: false, reason: 'coupon_not_found' }, { status: 400 });
    }
    return NextResponse.json(await validateCoupon(code));
  } catch (e) {
    return NextResponse.json({ valid: false, reason: 'coupon_not_found', error: (e as Error).message }, { status: 502 });
  }
}
