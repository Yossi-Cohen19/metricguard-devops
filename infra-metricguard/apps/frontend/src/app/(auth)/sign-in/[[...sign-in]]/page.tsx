import { SignIn } from "@clerk/nextjs";
import {
  AuthShell,
  AuthUnavailable,
  clerkDarkAppearance,
  isClerkConfiguredForAuth,
} from "../../_auth-shell";

export default function SignInPage() {
  return (
    <AuthShell mode="sign-in">
      {isClerkConfiguredForAuth ? (
        <SignIn appearance={clerkDarkAppearance} signUpUrl="/sign-up" />
      ) : (
        <AuthUnavailable mode="sign-in" />
      )}
    </AuthShell>
  );
}
