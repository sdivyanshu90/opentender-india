/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: {
          50: "#f7f8fa",
          100: "#eef1f5",
          200: "#dfe4ec",
          300: "#c6cdd9",
          400: "#68758b",
          500: "#5b667a",
          600: "#3f4a5e",
          700: "#2c3546",
          800: "#1d2534",
          900: "#131a26",
        },
        accent: {
          50: "#eaf1ff",
          100: "#d9e7ff",
          200: "#bcd5ff", 300: "#8ab7ff", 400: "#5894ff",
          500: "#2970ed",
          600: "#185adb",
          700: "#1349b7",
        },
      },
      fontFamily: {
        sans: [
          "Inter",
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Roboto",
          "Noto Sans",
          "sans-serif",
        ],
      },
    },
  },
  plugins: [],
};
