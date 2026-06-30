import { SignUp } from "@clerk/nextjs";
import {
  AuthShell,
  AuthUnavailable,
  clerkDarkAppearance,
  isClerkConfiguredForAuth,
} from "../../_auth-shell";

const AUTH_FALLBACK_URL = "/overview";

export default function SignUpPage() {
  return (
    <AuthShell mode="sign-up">
      {isClerkConfiguredForAuth ? (
        <SignUp
          appearance={clerkDarkAppearance}
          fallbackRedirectUrl={AUTH_FALLBACK_URL}
          signInFallbackRedirectUrl={AUTH_FALLBACK_URL}
          signInUrl="/sign-in"
        />
      ) : (
        <AuthUnavailable mode="sign-up" />
      )}
    </AuthShell>
  );
}
