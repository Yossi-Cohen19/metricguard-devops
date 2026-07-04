export type ClerkThemeMode = "dark" | "light";

type ClerkAppearanceOverrides = {
  variables?: Record<string, string>;
  elements?: Record<string, string>;
};

const DARK_VARIABLES = {
  colorBackground: "#0b1120",
  colorForeground: "#e5e7eb",
  colorInput: "#0f172a",
  colorInputForeground: "#e5e7eb",
  colorMutedForeground: "#94a3b8",
  colorPrimary: "#3b82f6",
  colorPrimaryForeground: "#ffffff",
  colorDanger: "#f87171",
  colorBorder: "#1e293b",
  colorRing: "#3b82f6",
  colorText: "#e5e7eb",
  colorTextSecondary: "#94a3b8",
  colorInputBackground: "#0f172a",
  borderRadius: "0.5rem",
};

const LIGHT_VARIABLES = {
  colorBackground: "#ffffff",
  colorForeground: "#0f172a",
  colorInput: "#f8fafc",
  colorInputForeground: "#0f172a",
  colorMutedForeground: "#475569",
  colorPrimary: "#2563eb",
  colorPrimaryForeground: "#ffffff",
  colorDanger: "#dc2626",
  colorBorder: "#cbd5e1",
  colorRing: "#2563eb",
  colorText: "#0f172a",
  colorTextSecondary: "#475569",
  colorInputBackground: "#f8fafc",
  borderRadius: "0.5rem",
};

const SHARED_ELEMENTS = {
  rootBox: "text-foreground",
  cardBox: "shadow-none",
  card: "border border-border bg-background text-foreground shadow-xl",
  headerTitle: "text-foreground",
  headerSubtitle: "text-muted-foreground",
  formFieldLabel: "text-foreground",
  formFieldInput:
    "border-border bg-background text-foreground placeholder:text-muted-foreground focus:border-primary",
  formFieldInput__emailAddress:
    "border-border bg-background text-foreground placeholder:text-muted-foreground focus:border-primary",
  formButtonPrimary: "bg-primary text-primary-foreground hover:bg-primary/90",
  footer: "bg-transparent",
  footerActionText: "text-muted-foreground",
  footerActionLink: "text-primary hover:text-primary/80",
  identityPreviewText: "text-foreground",
  identityPreviewEditButton: "text-primary",
  organizationPreviewMainIdentifier: "text-foreground",
  organizationPreviewSecondaryIdentifier: "text-muted-foreground",
  organizationSwitcherPopoverCard: "border border-border bg-popover text-popover-foreground shadow-xl",
  organizationSwitcherPopoverActionButton: "text-popover-foreground hover:bg-accent",
  organizationSwitcherPopoverActionButtonText: "text-popover-foreground",
  organizationSwitcherPopoverFooter: "bg-transparent",
  userButtonPopoverCard: "border border-border bg-popover text-popover-foreground shadow-xl",
  userButtonPopoverActionButton: "text-popover-foreground hover:bg-accent",
  userButtonPopoverActionButtonText: "text-popover-foreground",
};

const AUTH_DARK_ELEMENTS = {
  rootBox: "w-full",
  cardBox: "w-full shadow-none",
  card: "w-full border border-white/10 bg-slate-950/85 text-slate-50 shadow-2xl backdrop-blur-xl",
  headerTitle: "text-slate-50",
  headerSubtitle: "text-slate-400",
  socialButtonsBlockButton:
    "border-white/10 bg-slate-900/70 text-slate-100 transition hover:-translate-y-px hover:border-emerald-400/30 hover:bg-slate-900 hover:shadow-[0_10px_30px_rgba(16,185,129,0.12)]",
  dividerLine: "bg-white/10",
  dividerText: "text-slate-500",
  formFieldLabel: "text-slate-300",
  formFieldInput:
    "border-white/10 bg-slate-900/70 text-slate-50 placeholder:text-slate-500 focus:border-emerald-400/50 focus:shadow-[0_0_0_3px_rgba(16,185,129,0.12)]",
  formButtonPrimary:
    "bg-blue-500 text-white transition hover:-translate-y-px hover:bg-blue-400 hover:shadow-[0_14px_34px_rgba(59,130,246,0.26)]",
  footerActionText: "text-slate-400",
  footerActionLink: "text-emerald-300 hover:text-emerald-200",
  identityPreviewText: "text-slate-300",
  identityPreviewEditButton: "text-emerald-300",
};

export function clerkThemeModeFromResolvedTheme(theme?: string | null): ClerkThemeMode {
  return theme === "light" ? "light" : "dark";
}

export function createClerkAppearance(
  mode: ClerkThemeMode,
  overrides: ClerkAppearanceOverrides = {},
) {
  const themeClass = `mg-clerk-theme-${mode}`;
  const inputClass = `mg-clerk-input-${mode}`;
  const elements = {
    ...SHARED_ELEMENTS,
    ...overrides.elements,
  };

  return {
    variables: {
      ...(mode === "light" ? LIGHT_VARIABLES : DARK_VARIABLES),
      ...overrides.variables,
    },
    elements: {
      ...elements,
      rootBox: `${elements.rootBox ?? ""} ${themeClass}`.trim(),
      formFieldInput: `${elements.formFieldInput ?? ""} ${inputClass}`.trim(),
      formFieldInput__emailAddress:
        `${elements.formFieldInput__emailAddress ?? elements.formFieldInput ?? ""} ${inputClass}`.trim(),
    },
  };
}

export const clerkAuthAppearance = createClerkAppearance("dark", {
  elements: AUTH_DARK_ELEMENTS,
});
