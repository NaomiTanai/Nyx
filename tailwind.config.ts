import type { Config } from "tailwindcss";

/**
 * Nyx design tokens. The whole palette lives here; components must use
 * these tokens (blush-*, ink, dim, success, danger) and never hardcode hex.
 */
const config: Config = {
  darkMode: "class",
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        white: "#FFFFFF",
        // Rose-pink brand scale on a white base.
        blush: {
          50: "#FFFBFB", // page background
          100: "#FBE9EC", // highlights, badges, selected rows
          200: "#F5E1E4", // subtle card borders
          300: "#EFC7CD", // stronger dividers
          400: "#E28B97", // light accents
          500: "#D9606F", // primary accent (buttons, active tabs, links)
          600: "#C24B5B", // hover / pressed state of the primary accent
          700: "#A63B49", // reserved for future emphasis
          800: "#3A262B", // dark borders / raised surfaces
          900: "#24181C", // dark card surface
          950: "#161012", // dark page background
        },
        // Text
        ink: { DEFAULT: "#2B1F21", dark: "#F7EEF0" },
        dim: { DEFAULT: "#7A6568", dark: "#C9B5B9" },
        // Semantic states, chosen to meet WCAG 2.2 AA contrast (>= 4.5:1) on white and blush-50.
        success: { DEFAULT: "#2E744F", dark: "#5EC98B" },
        danger: { DEFAULT: "#B3261E", dark: "#F88379" },
      },
      fontFamily: {
        sans: ["var(--font-inter)", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      borderRadius: {
        xl: "0.75rem",
      },
      boxShadow: {
        card: "0 1px 2px 0 rgb(43 31 33 / 0.04)",
      },
      // Standard keyboard focus ring token (see app/globals.css).
      ringColor: {
        focus: "var(--nyx-focus-ring)",
      },
      ringOffsetColor: {
        focus: "var(--nyx-focus-halo)",
      },
    },
  },
  plugins: [],
};

export default config;
