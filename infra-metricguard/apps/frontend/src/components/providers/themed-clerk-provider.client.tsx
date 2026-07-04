"use client";

import { ClerkProvider } from "@clerk/nextjs";
import { useTheme } from "next-themes";
import { useMemo } from "react";
import {
  clerkThemeModeFromResolvedTheme,
  createClerkAppearance,
  type ClerkThemeMode,
} from "@/lib/clerk-appearance";

type ThemedClerkProviderProps = {
  children: React.ReactNode;
  publishableKey: string;
  nonce?: string;
};

type ClerkAppearanceOverrides = Parameters<typeof createClerkAppearance>[1];

function useClerkThemeMode(): ClerkThemeMode {
  const { resolvedTheme, theme } = useTheme();
  return clerkThemeModeFromResolvedTheme(resolvedTheme ?? theme);
}

export function useThemedClerkAppearance(overrides?: ClerkAppearanceOverrides) {
  const mode = useClerkThemeMode();
  return useMemo(() => createClerkAppearance(mode, overrides), [mode, overrides]);
}

export function ThemedClerkProvider({
  children,
  publishableKey,
  nonce,
}: ThemedClerkProviderProps) {
  const appearance = useThemedClerkAppearance();

  return (
    <ClerkProvider publishableKey={publishableKey} dynamic nonce={nonce} appearance={appearance}>
      {children}
    </ClerkProvider>
  );
}
