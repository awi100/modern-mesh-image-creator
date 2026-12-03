// Print colour compensation — the lightness boost applied before a design is
// sent to the printer.
//
// Lifted out of `pdf-export.ts` so it can be used without pulling jsPDF in.
// `pdf-export` re-exports it, so every existing import site is unchanged.

// ---- Print color compensation ----
// Compensates for 3rd-party printer darkening saturated and dark colors.
// Printers darken based on ink density, which depends on BOTH lightness and
// saturation. A saturated mid-tone purple (L=52, S=36) prints much darker
// than it appears on screen.
//
// PRINT_BOOST_MAX: max lightness points added to the highest-ink-density colors.
// PRINT_LIGHTNESS_THRESHOLD: pure-lightness cutoff — above this, no boost at all.
// PRINT_SATURATION_WEIGHT: how much saturation contributes to ink density (0-1).
//   0 = ignore saturation, 1 = fully saturated mid-tones get same boost as darks.
//
// Change these values based on test prints.
const PRINT_BOOST_MAX = 12;
const PRINT_LIGHTNESS_THRESHOLD = 65;
const PRINT_SATURATION_WEIGHT = 0.4;

export function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;

  if (max === min) return { h: 0, s: 0, l: l * 100 };

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);

  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;

  return { h: h * 360, s: s * 100, l: l * 100 };
}

export function hslToHex(h: number, s: number, l: number): string {
  s /= 100;
  l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const toHex = (v: number) => Math.round(v * 255).toString(16).padStart(2, "0");
  return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`;
}

/**
 * Lighten colors for print compensation based on ink density.
 * Ink density is estimated from both darkness (low lightness) and saturation.
 * A saturated purple at L=52 gets a meaningful boost. A pale pink at L=86 doesn't.
 * Contrast is preserved — the boost is proportional to each color's ink density,
 * so two similar colors maintain their relative difference.
 */
export function adjustColorForPrint(hex: string): string {
  const hsl = hexToHsl(hex);
  if (hsl.l >= PRINT_LIGHTNESS_THRESHOLD) return hex;

  // Darkness factor: 1.0 at L=0, tapering to 0 at threshold
  const darknessFactor = 1 - hsl.l / PRINT_LIGHTNESS_THRESHOLD;

  // Saturation factor: saturated colors use more ink, even at moderate lightness
  const saturationFactor = (hsl.s / 100) * PRINT_SATURATION_WEIGHT;

  // Combined ink density: darkness is primary, saturation adds to it
  const inkDensity = Math.min(1, darknessFactor + saturationFactor * darknessFactor);

  const boost = PRINT_BOOST_MAX * inkDensity;
  return hslToHex(hsl.h, hsl.s, hsl.l + boost);
}
