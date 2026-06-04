/**
 * Plan 4 Phase 3 / Carry-over C-2 — devtest production gate.
 *
 * /devtest/* surfaces are normally 404 in production. The screenshot harness
 * needs the cinematic happy-variant captures (HeroDollarGlow, beam, ticker,
 * Share-to-Canva) which only render against seeded fixtures — so set
 * MG_DEVTEST_ENABLED=1 on the Frontend pod env to opt the routes back in.
 *
 * Default-deny is preserved: any value other than the literal string "1"
 * keeps the route 404 in production.
 */
export function isDevtestAccessible(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === 'production') {
    return env.MG_DEVTEST_ENABLED === '1';
  }
  return true;
}
