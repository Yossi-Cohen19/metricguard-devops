import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CouponRedeemForm } from '@/components/credits/coupon-redeem-form.client';

describe('CouponRedeemForm polish (Plan 4 Inc 10 Task 10)', () => {
  it('Redeem button does NOT carry the variant="secondary" / "ghost" / "outline" class', () => {
    render(<CouponRedeemForm currentBalance={3} onSuccess={() => {}} />);
    const btn = screen.getByRole('button', { name: /redeem/i });
    // shadcn default Button variant emits bg-primary; secondary/ghost/outline emit other tokens
    expect(btn.className).not.toMatch(/\bbg-secondary\b/);
    expect(btn.className).not.toMatch(/\bbg-transparent\b/);
    expect(btn.className).toMatch(/\bbg-primary\b/);
  });

  it('placeholder is sentence-case "Enter your coupon code" (not shouty uppercase)', () => {
    render(<CouponRedeemForm currentBalance={3} onSuccess={() => {}} />);
    const input = screen.getByPlaceholderText('Enter your coupon code');
    expect(input).toBeTruthy();
  });

  it('input field is no longer styled as uppercase tracking-wide (placeholder reads as input, not button label)', () => {
    render(<CouponRedeemForm currentBalance={3} onSuccess={() => {}} />);
    const input = screen.getByPlaceholderText('Enter your coupon code');
    expect(input.className).not.toMatch(/\buppercase\b/);
    expect(input.className).not.toMatch(/\btracking-wide\b/);
    // mono is fine for code legibility; keep font-mono
    expect(input.className).toMatch(/\bfont-mono\b/);
  });
});
