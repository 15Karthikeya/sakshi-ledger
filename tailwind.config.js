export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "#F4F6F9",
        ink: "#17253B",
        brand: { 700: "#234DB5", 800: "#163B91", 100: "#EAF0FC" },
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
