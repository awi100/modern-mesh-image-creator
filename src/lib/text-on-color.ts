/**
 * Black or white text, whichever is easier to read on a thread's color.
 *
 * The switch is where the two have equal contrast by WCAG 1.4.3's formula, so
 * the text always reaches 4.5:1. The usual "brightness over half" rule put
 * white on mid reds and oranges, at under 4:1.
 */
export function textOn(hex: string): "#000000" | "#FFFFFF" {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#000000" : "#FFFFFF";
}
