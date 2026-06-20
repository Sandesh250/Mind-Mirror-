import type { Config } from "tailwindcss";

/**
 * Tailwind is wired to DDS (Dheeran Design System) tokens — the CSS variables
 * live in `src/styles/tokens.css` and this config just exposes them as
 * Tailwind class names. Single source of truth.
 */
const config: Config = {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  darkMode: ["class", '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        canvas: "var(--dds-canvas)",
        surface: "var(--dds-surface)",
        "surface-2": "var(--dds-surface-2)",
        "surface-3": "var(--dds-surface-3)",
        border: "var(--dds-border)",
        "border-strong": "var(--dds-border-strong)",
        ink: {
          1: "var(--dds-ink-1)",
          2: "var(--dds-ink-2)",
          3: "var(--dds-ink-3)",
          4: "var(--dds-ink-4)",
          inv: "var(--dds-ink-inv)",
        },
        amber: {
          50: "var(--dds-amber-50)",
          100: "var(--dds-amber-100)",
          200: "var(--dds-amber-200)",
          300: "var(--dds-amber-300)",
          400: "var(--dds-amber-400)",
          500: "var(--dds-amber-500)",
          600: "var(--dds-amber-600)",
          700: "var(--dds-amber-700)",
          800: "var(--dds-amber-800)",
          900: "var(--dds-amber-900)",
        },
        accent: "var(--dds-accent)",
        "accent-hover": "var(--dds-accent-hover)",
        "accent-press": "var(--dds-accent-press)",
        "accent-soft": "var(--dds-accent-soft)",
        "accent-fg": "var(--dds-accent-fg)",
        success: "var(--dds-success)",
        "success-soft": "var(--dds-success-soft)",
        warning: "var(--dds-warning)",
        "warning-soft": "var(--dds-warning-soft)",
        danger: "var(--dds-danger)",
        "danger-soft": "var(--dds-danger-soft)",
        info: "var(--dds-info)",
        "info-soft": "var(--dds-info-soft)",
      },
      fontFamily: {
        sans: ["Geist", "Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["Geist", "Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        serif: ["'Instrument Serif'", "Georgia", "serif"],
        mono: ["'Geist Mono'", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      fontSize: {
        xs: ["12px", { lineHeight: "1.5" }],
        sm: ["13px", { lineHeight: "1.55" }],
        base: ["15px", { lineHeight: "1.65" }],
        md: ["16px", { lineHeight: "1.6" }],
        lg: ["18px", { lineHeight: "1.55" }],
        xl: ["22px", { lineHeight: "1.3" }],
        "2xl": ["28px", { lineHeight: "1.2" }],
        "3xl": ["36px", { lineHeight: "1.15" }],
        "4xl": ["48px", { lineHeight: "1.1" }],
        "5xl": ["64px", { lineHeight: "1.02" }],
        "6xl": ["84px", { lineHeight: "0.98" }],
      },
      letterSpacing: {
        tightest: "-0.045em",
        tighter: "-0.035em",
        tight: "-0.02em",
        normal: "0",
        wide: "0.04em",
        wider: "0.12em",
      },
      borderRadius: {
        xs: "4px",
        sm: "6px",
        md: "10px",
        lg: "14px",
        xl: "20px",
        "2xl": "28px",
        pill: "999px",
      },
      boxShadow: {
        xs: "var(--dds-shadow-xs)",
        sm: "var(--dds-shadow-sm)",
        md: "var(--dds-shadow-md)",
        lg: "var(--dds-shadow-lg)",
        xl: "var(--dds-shadow-xl)",
        glow: "var(--dds-shadow-glow)",
      },
      transitionTimingFunction: {
        "out-dds": "cubic-bezier(0.2, 0.8, 0.2, 1)",
        "spring-dds": "cubic-bezier(0.34, 1.56, 0.64, 1)",
      },
      transitionDuration: {
        fast: "140ms",
        base: "220ms",
        slow: "420ms",
        xl: "720ms",
      },
      maxWidth: {
        app: "1400px",
        marketing: "1200px",
      },
      backgroundImage: {
        "amber-glow": "radial-gradient(ellipse at center, rgba(246,126,14,0.14), transparent 70%)",
        "grid-light": "linear-gradient(var(--dds-overlay) 1px, transparent 1px), linear-gradient(90deg, var(--dds-overlay) 1px, transparent 1px)",
      },
      keyframes: {
        "fade-up": {
          "0%": { opacity: "0", transform: "translateY(8px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        "fade-in": {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
        "scale-in": {
          "0%": { opacity: "0", transform: "scale(0.96)" },
          "100%": { opacity: "1", transform: "scale(1)" },
        },
        shimmer: {
          "0%": { backgroundPosition: "-200% 0" },
          "100%": { backgroundPosition: "200% 0" },
        },
      },
      animation: {
        "fade-up": "fade-up 420ms cubic-bezier(0.2, 0.8, 0.2, 1) both",
        "fade-in": "fade-in 220ms cubic-bezier(0.2, 0.8, 0.2, 1) both",
        "scale-in": "scale-in 220ms cubic-bezier(0.34, 1.56, 0.64, 1) both",
        shimmer: "shimmer 2s linear infinite",
      },
    },
  },
  plugins: [],
};

export default config;
