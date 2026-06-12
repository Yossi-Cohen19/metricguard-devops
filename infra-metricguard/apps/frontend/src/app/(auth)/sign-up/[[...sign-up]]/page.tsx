import { SignUp } from "@clerk/nextjs";
import {
  AuthShell,
  AuthUnavailable,
  clerkDarkAppearance,
  isClerkConfiguredForAuth,
} from "../../_auth-shell";

export default function SignUpPage() {
  return (
    <AuthShell mode="sign-up">
      {isClerkConfiguredForAuth ? (
        <SignUp appearance={clerkDarkAppearance} signInUrl="/sign-in" />
      ) : (
        <AuthUnavailable mode="sign-up" />
      )}
    </AuthShell>
  );
}
