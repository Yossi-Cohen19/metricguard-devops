import type { Config } from "tailwindcss";
import tailwindAnimate from "tailwindcss-animate";

const config: Config = {
  darkMode: "class",
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        success: "hsl(var(--success))",
        warning: "hsl(var(--warning))",
        brand: {
          50: "#eef7ff",
          100: "#d9edff",
          200: "#bce0ff",
          300: "#8eccff",
          400: "#59aeff",
          500: "#338bfc",
          600: "#1d6cf1",
          700: "#1555de",
          800: "#1846b4",
          900: "#193e8d",
          950: "#142756",
        },
        /* Semantic severity tokens — theme-aware via CSS vars */
        severity: {
          critical: "hsl(var(--severity-critical))",
          high: "hsl(var(--severity-high))",
          medium: "hsl(var(--severity-medium))",
          low: "hsl(var(--severity-low))",
          info: "hsl(var(--severity-info))",
          resolved: "hsl(var(--severity-resolved))",
        },
        /* Spec §8.3 — MetricGuard cinematic palette */
        mg: {
          'danger-glow': 'hsl(var(--mg-danger-glow))',
          danger: 'hsl(var(--mg-danger))',
          warn: 'hsl(var(--mg-warn))',
          ok: 'hsl(var(--mg-ok))',
          info: 'hsl(var(--mg-info))',
          'severity-1': 'hsl(var(--mg-severity-density-1))',
          'severity-2': 'hsl(var(--mg-severity-density-2))',
          'severity-3': 'hsl(var(--mg-severity-density-3))',
          'severity-4': 'hsl(var(--mg-severity-density-4))',
          'severity-5': 'hsl(var(--mg-severity-density-5))',
        },
        'mg-density-clean': 'hsl(var(--mg-density-clean))',
        'mg-density-1': 'hsl(var(--mg-density-1))',
        'mg-density-2': 'hsl(var(--mg-density-2))',
        'mg-density-3': 'hsl(var(--mg-density-3))',
        'mg-density-4': 'hsl(var(--mg-density-4))',
        'mg-density-5': 'hsl(var(--mg-density-5))',
      },
      /* Plan 4 Phase 2 Task 5.9 (GAP 7) — expose the canonical
         --mg-severity-density-1..5 design tokens as Tailwind background
         utilities so consumers can write `bg-density-N` alongside the
         `.severity-density-N` utility classes defined in globals.css. The
         scale is theme-aware via the underlying CSS vars (light: density-5
         darkens; dark: density-5 brightens). */
      backgroundColor: {
        'density-1': 'hsl(var(--mg-severity-density-1))',
        'density-2': 'hsl(var(--mg-severity-density-2))',
        'density-3': 'hsl(var(--mg-severity-density-3))',
        'density-4': 'hsl(var(--mg-severity-density-4))',
        'density-5': 'hsl(var(--mg-severity-density-5))',
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      fontFamily: {
        /* Use CSS vars set by next/font so the font is always loaded */
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "Menlo", "monospace"],
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        "mg-live-dot": {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.35" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "mg-live-dot": "mg-live-dot 1.6s ease-in-out infinite",
      },
      /* Spec §8.2 — motion design tokens bound to CSS vars */
      transitionDuration: {
        'mg-instant': 'var(--mg-duration-instant)',
        'mg-fast': 'var(--mg-duration-fast)',
        'mg-base': 'var(--mg-duration-base)',
        'mg-slow': 'var(--mg-duration-slow)',
        'mg-slowest': 'var(--mg-duration-slowest)',
      },
      transitionTimingFunction: {
        'mg-out-quart': 'var(--mg-ease-out-quart)',
        'mg-in-quart': 'var(--mg-ease-in-quart)',
        'mg-in-out-quart': 'var(--mg-ease-in-out-quart)',
        'mg-snap': 'var(--mg-ease-snap)',
        'mg-standard': 'var(--mg-ease-standard)',
      },
    },
  },
  plugins: [tailwindAnimate],
};

export default config;
