import localFont from "next/font/local";

/** The edition beside the logo on the sign-in pages (`font-brand`); in its own file, imported by the (auth) layout only: next/font preloads every font of a file wherever it is imported. */
export const jakarta = localFont({
  src: "../../../node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2",
  weight: "200 800",
  style: "normal",
  display: "swap",
  variable: "--font-jakarta",
  fallback: ["ui-sans-serif", "system-ui", "sans-serif"],
});
