import { expect, it } from "vitest";
import {
  canonicalColor,
  luminance,
  rasterType,
  readableInk,
  readableTint,
  validateWallpaper,
} from "./appearance";

it("accepts only valid, canonical hex colors", () => {
  expect(canonicalColor("#aF000B")).toBe("#af000b");
  for (const invalid of ["#000", "#aabbcc ", "red", "url(blob:x)", null, "#00112233"])
    expect(canonicalColor(invalid)).toBeNull();
});

it("selects readable ink for both ends of the custom fill, and a readable surface tint", () => {
  const ratio = (a: string, b: string) => {
    const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (values[0] + 0.05) / (values[1] + 0.05);
  };
  for (const c of ["#000000", "#ffffff", "#757575", "#f0f900", "#130089", "#ff0000", "#17f7bc"]) {
    expect(ratio(c, readableInk(c))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(readableTint(c, false), "#eae7fa")).toBeGreaterThanOrEqual(4.5);
    expect(ratio(readableTint(c, true), "#34304b")).toBeGreaterThanOrEqual(4.5);
  }
});

it("recognizes actual image bytes, not a claimed type or file extension", async () => {
  expect(rasterType(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe("image/png");
  expect(rasterType(Uint8Array.from([255, 216, 255]))).toBe("image/jpeg");
  expect(rasterType(new TextEncoder().encode("RIFF0000WEBP"))).toBe("image/webp");
  expect(rasterType(new TextEncoder().encode("<svg/>"))).toBeNull();
  await expect(validateWallpaper(new Blob([new Uint8Array(12 * 1024 * 1024 + 1)]))).rejects.toThrow(
    "12 MB",
  );
});
