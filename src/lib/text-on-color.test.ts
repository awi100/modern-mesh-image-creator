import { describe, expect, it } from "vitest";
import { DMC_PEARL_COTTON } from "./dmc-pearl-cotton";
import { textOn } from "./text-on-color";

const light = (hex: string) =>
  [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a: string, b: string) => {
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe("textOn", () => {
  it("can be read on every thread in the palette", () => {
    const faint = DMC_PEARL_COTTON.filter((c) => contrast(c.hex, textOn(c.hex)) < 4.5).map((c) => c.dmcNumber);
    expect(faint).toEqual([]);
  });

  it("is black on white, and white on black", () => {
    expect(textOn("#ffffff")).toBe("#000000");
    expect(textOn("#000000")).toBe("#FFFFFF");
  });
});
