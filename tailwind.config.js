export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "var(--surface)",
        ink: "var(--ink)",
        brand: { 700: "var(--brand)", 800: "var(--navy)", 100: "var(--brand-soft)" },
        amber: { 700: "#9A5B00" },
      },
      fontFamily: {
        sans: [
          '"Noto Sans Telugu"',
          '"Noto Sans Devanagari"',
          "system-ui",
          "sans-serif",
        ],
      },
    },
  },
  plugins: [],
};
