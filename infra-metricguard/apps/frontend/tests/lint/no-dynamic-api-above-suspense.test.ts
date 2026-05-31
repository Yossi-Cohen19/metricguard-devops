import { describe, it } from "vitest";
import { RuleTester } from "eslint";
// eslint-disable-next-line @typescript-eslint/no-var-requires
const rule = require("../../eslint-rules/no-dynamic-api-above-suspense");

const tester = new RuleTester({
  parser: require.resolve("@typescript-eslint/parser"),
  parserOptions: { ecmaVersion: 2022, sourceType: "module", ecmaFeatures: { jsx: true } },
});

describe("no-dynamic-api-above-suspense", () => {
  it("runs the ESLint RuleTester suite", () => {
    tester.run("no-dynamic-api-above-suspense", rule, {
      valid: [
        {
          code: `import { Suspense } from "react";\nexport default async function Page() {\n  return <Suspense fallback={null}><Inner /></Suspense>;\n}`,
        },
        {
          code: `import { cookies } from "next/headers";\nasync function Inner() { await cookies(); return null; }`,
        },
      ],
      invalid: [
        {
          code: `import { cookies } from "next/headers";\nimport { Suspense } from "react";\nexport default async function Page() {\n  await cookies();\n  return <Suspense fallback={null}><X /></Suspense>;\n}`,
          errors: [{ messageId: "dynamicAboveSuspense" }],
        },
        {
          code: `import { auth } from "@clerk/nextjs/server";\nimport { Suspense } from "react";\nexport default async function Page() {\n  const { userId } = await auth();\n  return <Suspense fallback={null}><X u={userId} /></Suspense>;\n}`,
          errors: [{ messageId: "dynamicAboveSuspense" }],
        },
      ],
    });
  });
});
