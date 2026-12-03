// Single source of truth for naming, colors and URLs. Rename here (+ src-tauri/tauri.conf.json).
export const brand = {
  name: "Abay All-in-One Tools",
  shortName: "Abay",
  websiteUrl: "https://abaytools.com",
  productUrl: "https://abaytools.com/all-in-one",
  pricingUrl: "https://abaytools.com/all-in-one/pricing",
  devicesUrl: "https://abaytools.com/account/devices",
  forgotPasswordUrl: "https://abaytools.com/forgot-password",
  licenseApiUrl: import.meta.env.DEV ? "http://localhost:8787" : "https://abaytools.com",
  colors: { primary: "#0e4c92", primaryForeground: "#ffffff", gold: "#f2a93b" },
} as const;

export const standaloneName = (toolName: string) => `${brand.shortName} ${toolName}`;
