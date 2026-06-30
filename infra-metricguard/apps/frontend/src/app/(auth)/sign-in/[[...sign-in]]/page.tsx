import { SignIn } from "@clerk/nextjs";
import {
  AuthShell,
  AuthUnavailable,
  clerkDarkAppearance,
  isClerkConfiguredForAuth,
} from "../../_auth-shell";

const AUTH_FALLBACK_URL = "/overview";

export default function SignInPage() {
  return (
    <AuthShell mode="sign-in">
      {isClerkConfiguredForAuth ? (
        <SignIn
          appearance={clerkDarkAppearance}
          fallbackRedirectUrl={AUTH_FALLBACK_URL}
          signUpFallbackRedirectUrl={AUTH_FALLBACK_URL}
          signUpUrl="/sign-up"
        />
      ) : (
        <AuthUnavailable mode="sign-in" />
      )}
    </AuthShell>
  );
}
