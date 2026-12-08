import type { Config } from "tailwindcss";

export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: {
          50: "#f6f7f9",
          100: "#eceef2",
          200: "#d5dae3",
          300: "#b0bac9",
          400: "#8694ab",
          500: "#677691",
          600: "#525f78",
          700: "#434d61",
          800: "#3a4252",
          900: "#343a46",
          950: "#23272e",
        },
        brand: {
          50: "#eef4ff",
          100: "#dce7fd",
          200: "#c1d5fc",
          300: "#96bafa",
          400: "#6494f5",
          500: "#406fef",
          600: "#2a51e4",
          700: "#223ed1",
          800: "#2235a9",
          900: "#213285",
          950: "#182052",
        },
      },
      fontFamily: {
        sans: ["ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
    },
  },
  plugins: [],
} satisfies Config;
