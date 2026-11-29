export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "#E9F5FF",
        ink: "#253445",
        brand: { 700: "#245DA6", 800: "#234F89", 100: "#DCECFF" },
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
