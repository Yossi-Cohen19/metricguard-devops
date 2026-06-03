// Audit batch rank=79 (R934-followup infra-metricguard audit, LOW).
//
// Minimal layout so Next.js scopes the (auth)/error.tsx boundary to
// /sign-in and /sign-up only. Renders children verbatim — the
// auth-specific chrome lives on the individual pages.
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
