// The portal's Astryx theme: Astryx Neutral with Top Flight navy (light) and gold (dark) as the accent.
// Text on the accent is white on navy, near-black on gold (WCAG AA on both).
import { defineTheme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral";

export const colorModes = ["light", "dark"] as const;

export const siteflyteTheme = defineTheme({
  name: "siteflyte",
  extends: neutralTheme,
  tokens: {
    "--color-accent": ["#14407a", "#f9ae15"],
    "--color-on-accent": ["#ffffff", "#14171c"],
  },
});
