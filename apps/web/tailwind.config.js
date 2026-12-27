/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}", "../../packages/voltcart/src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Geist Variable"', "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ['"Geist Mono Variable"', "ui-monospace", "monospace"],
      },
      colors: {
        ink: "#101828",
        action: "#0055FF",
        muted: "#475467",
        hairline: "#E4E7EC",
      },
      maxWidth: { shell: "1200px" },
      borderRadius: { card: "8px" },
    },
  },
  plugins: [],
};
