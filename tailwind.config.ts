import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#142238",
        muted: "#6d7c90",
        canvas: "#f4f7fb",
        accent: "#3268e8"
      },
      boxShadow: {
        soft: "0 16px 48px rgba(31, 51, 82, 0.08)"
      }
    }
  },
  plugins: []
};

export default config;
