// ESLint v8 config for the MetricGuard dashboard.
//
// Task 4.1 (Spec §9.3 + §9.4 hard rule #5): the custom rule
// `eslint-rules/no-dynamic-api-above-suspense.js` blocks dynamic Next.js
// APIs (cookies/headers/auth/getServerSession) called above a <Suspense>
// boundary in the same module — those calls silently downgrade a route
// from partial-prerender (◐) to fully dynamic (λ).
//
// The rule is enforced via its vitest unit test
// (`tests/lint/no-dynamic-api-above-suspense.test.ts`), which exercises
// the rule's full logic through ESLint's RuleTester. We intentionally
// DO NOT wire it into `npm run lint` in Task 4.1 — the existing lint
// script is `tsc --noEmit -p tsconfig.lint.json`, and adding ESLint to
// it would surface unrelated pre-existing lint findings across `src/`
// that are outside the scope of this task. A follow-up task can add
// the ESLint sweep separately.
//
// This file exists so a future `npx eslint` invocation has a sane
// baseline parser configuration to start from.

module.exports = {
  root: true,
  parser: "@typescript-eslint/parser",
  parserOptions: {
    ecmaVersion: 2022,
    sourceType: "module",
    ecmaFeatures: { jsx: true },
  },
  rules: {},
};
