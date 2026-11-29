export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "#F6F7F8",
        ink: "#252A31",
        brand: { 700: "#286454", 800: "#1B5042", 100: "#E8F2ED" },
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
