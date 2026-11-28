export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: { paper: "#FAF7F0", ink: "#1B1F1C", green: { 700: "#14532D", 800: "#0F3F22", 100: "#E3EFE6" }, amber: { 700: "#9A5B00" } },
      fontFamily: { sans: ['"Noto Sans Telugu"', '"Noto Sans Devanagari"', "system-ui", "sans-serif"] },
    },
  },
  plugins: [],
};
