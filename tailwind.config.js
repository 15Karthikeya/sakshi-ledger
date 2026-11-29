export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "#111716",
        ink: "#EDF2EF",
        brand: { 700: "#83D8B1", 800: "#1B5042", 100: "#233D32" },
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
