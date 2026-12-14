import { useEffect, useLayoutEffect, useRef, useState } from "react";

const imageLabel = "请选择有效的 PNG、JPEG 或 WebP 图片。";
const limit = 12 * 1024 * 1024;
const keys = { primary: "zenv-custom-primary", accent: "zenv-custom-accent" } as const;
export type ColorKey = keyof typeof keys;
export type Palette = Record<ColorKey, string | null>;

export function canonicalColor(value: unknown): string | null {
  return typeof value === "string" && /^#[a-f\d]{6}$/i.test(value) ? value.toLowerCase() : null;
}

function initialColor(key: ColorKey) {
  try {
    return canonicalColor(localStorage.getItem(keys[key]));
  } catch {
    return null;
  }
}

export function luminance(hex: string) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return rgb
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
}

export function readableInk(fill: string) {
  return luminance(fill) > Math.sqrt(0.05 * 1.05) - 0.05 ? "#000000" : "#ffffff";
}

export function readableTint(color: string, dark: boolean) {
  // Preserve hue while moving luminance away from the neutral glass reading surfaces.
  const surface = dark ? luminance("#34304b") : luminance("#eae7fa");
  const target = dark ? 255 : 0;
  const channels = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  for (let i = 0; i <= 20; i++) {
    const tint =
      "#" +
      channels
        .map((v) =>
          Math.round(v + ((target - v) * i) / 20)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("");
    const light = luminance(tint);
    if ((Math.max(light, surface) + 0.05) / (Math.min(light, surface) + 0.05) >= 4.5) return tint;
  }
  return dark ? "#ffffff" : "#000000";
}

export function rasterType(bytes: Uint8Array): string | null {
  const starts = (...signature: number[]) => signature.every((v, i) => bytes[i] === v);
  if (starts(137, 80, 78, 71, 13, 10, 26, 10)) return "image/png";
  if (starts(255, 216, 255)) return "image/jpeg";
  if (starts(82, 73, 70, 70) && bytes.slice(8, 12).join(",") === "87,69,66,80") return "image/webp";
  return null;
}

export function rasterDimensions(bytes: Uint8Array, type: string): [number, number] | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (type === "image/png") {
    if (bytes.length < 24 || view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452)
      return null;
    return [view.getUint32(16), view.getUint32(20)];
  }
  if (type === "image/jpeg") {
    let i = 2;
    while (i + 4 < bytes.length && bytes[i++] === 0xff) {
      while (bytes[i] === 0xff) i++;
      const marker = bytes[i++];
      if (i + 2 > bytes.length || marker === 0xda || marker === 0xd9) return null;
      if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      const length = view.getUint16(i);
      if (length < 2 || i + length > bytes.length) return null;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (length < 8) return null;
        return [view.getUint16(i + 5), view.getUint16(i + 3)];
      }
      i += length;
    }
  }
  if (type === "image/webp" && bytes.length >= 25) {
    const tag = view.getUint32(12);
    const chunkSize = view.getUint32(16, true);
    if (20 + chunkSize > bytes.length) return null;
    if (tag === 0x56503858 && chunkSize >= 10) {
      const u24 = (i: number) => bytes[i] + bytes[i + 1] * 256 + bytes[i + 2] * 65536;
      return [u24(24) + 1, u24(27) + 1];
    }
    if (tag === 0x5650384c && chunkSize >= 5 && bytes[20] === 0x2f) {
      const size = view.getUint32(21, true);
      return [(size & 0x3fff) + 1, ((size >>> 14) & 0x3fff) + 1];
    }
    if (
      tag === 0x56503820 &&
      chunkSize >= 10 &&
      bytes[23] === 0x9d &&
      bytes[24] === 1 &&
      bytes[25] === 0x2a
    )
      return [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff];
  }
  return null;
}

function assertDimensions(w: number, h: number) {
  if (!w || !h) throw new Error(imageLabel);
  if (w > 8192 || h > 8192 || w * h > 30_000_000)
    throw new Error("图片边长须不超过 8192 像素，总像素须不超过 3000 万。");
}

export async function validateWallpaper(input: Blob) {
  if (!input.size || input.size > limit) throw new Error("图片大小须在 12 MB 以内。");
  const bytes = new Uint8Array(await input.arrayBuffer());
  const type = rasterType(bytes);
  const size = type && rasterDimensions(bytes, type);
  if (!type || !size) throw new Error(imageLabel);
  assertDimensions(...size);
  const blob = input.slice(0, input.size, type);
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw new Error(imageLabel);
    });
    assertDimensions(img.naturalWidth, img.naturalHeight);
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function wallpaperStore(
  mode: IDBTransactionMode,
  change?: Blob | null,
): Promise<Blob | null> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("zenv-appearance", 1);
    let blocked = false;
    req.onupgradeneeded = () => req.result.createObjectStore("assets");
    req.onsuccess = () => {
      if (blocked) req.result.close();
      else resolve(req.result);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => {
      blocked = true;
      reject(new Error("外观存储暂不可用。"));
    };
  });
  try {
    return await new Promise<Blob | null>((resolve, reject) => {
      const transaction = database.transaction("assets", mode);
      const store = transaction.objectStore("assets");
      const req =
        mode === "readonly"
          ? store.get("wallpaper")
          : change
            ? store.put(change, "wallpaper")
            : store.delete("wallpaper");
      transaction.oncomplete = () => resolve(req.result instanceof Blob ? req.result : null);
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

export function useAppearance(dark: boolean) {
  const [palette, setPalette] = useState<Palette>(() => ({
    primary: initialColor("primary"),
    accent: initialColor("accent"),
  }));
  const [image, setImage] = useState<Blob | null>(null);
  const [wallpaperBusy, setWallpaperBusy] = useState(true);
  const [error, setError] = useState("");
  const busy = useRef(true);

  useEffect(() => {
    let active = true;
    if (typeof indexedDB === "undefined") {
      busy.current = false;
      setWallpaperBusy(false);
      return;
    }
    wallpaperStore("readonly")
      .then(async (blob) => {
        if (!blob || !active) return;
        const valid = await validateWallpaper(blob);
        if (active) setImage(valid);
      })
      .catch(() => {
        if (active) setError("无法读取自定义背景，已使用默认插画。");
      })
      .finally(() => {
        if (!active) return;
        busy.current = false;
        setWallpaperBusy(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useLayoutEffect(() => {
    if (!image) return;
    const root = document.documentElement;
    const url = URL.createObjectURL(image);
    root.style.setProperty("--zenv-wallpaper", `url("${url}")`);
    root.dataset.zenvWallpaper = "";
    return () => {
      root.style.removeProperty("--zenv-wallpaper");
      delete root.dataset.zenvWallpaper;
      URL.revokeObjectURL(url);
    };
  }, [image]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const { primary, accent } = palette;
    const variables: Record<string, string> = {};
    if (primary) {
      const tint = readableTint(primary, dark);
      Object.assign(variables, {
        "--primary": tint,
        "--primary-strong": tint,
        "--primary-foreground": readableInk(tint),
        "--action-fill": `linear-gradient(122deg, color-mix(in srgb, ${primary} 95%, ${readableInk(primary) === "#ffffff" ? "#000000" : "#ffffff"}), ${primary})`,
        "--action-ink": readableInk(primary),
        "--action-shadow": `0 4px 12px color-mix(in srgb, ${primary} 25%, transparent), inset 0 1px 1px rgb(255 255 255 / 32%)`,
      });
    }
    if (accent) {
      variables["--accent"] = `color-mix(in srgb, ${accent} 16%, var(--surface-2))`;
      variables["--accent-foreground"] = readableTint(accent, dark);
      variables["--zenv-accent"] = accent;
      variables["--ring"] = readableTint(accent, dark);
      variables["--resource-bg"] =
        `linear-gradient(118deg, color-mix(in srgb, ${accent} 12%, var(--card)), var(--card))`;
    }
    for (const [k, v] of Object.entries(variables)) root.style.setProperty(k, v);
    return () => {
      for (const k of Object.keys(variables)) root.style.removeProperty(k);
    };
  }, [palette, dark]);

  function changeColor(key: ColorKey, value: string | null) {
    const next = canonicalColor(value);
    if (value !== null && !next) return;
    try {
      if (next) localStorage.setItem(keys[key], next);
      else localStorage.removeItem(keys[key]);
      setPalette((state) => ({ ...state, [key]: next }));
      setError("");
    } catch {
      setError("无法保存主题配色，已保留原设置。");
    }
  }

  async function changeWallpaper(file: File | null) {
    if (busy.current) return false;
    busy.current = true;
    setWallpaperBusy(true);
    setError("");
    try {
      let next: Blob | null = null;
      if (file) {
        try {
          next = await validateWallpaper(file);
        } catch (e) {
          setError(e instanceof Error ? e.message : imageLabel);
          return false;
        }
      }
      await wallpaperStore("readwrite", next);
      setImage(next);
      return true;
    } catch {
      setError("无法保存背景图片，已保留原设置。");
      return false;
    } finally {
      busy.current = false;
      setWallpaperBusy(false);
    }
  }

  return { palette, changeColor, customImage: !!image, changeWallpaper, wallpaperBusy, error };
}

export type Appearance = ReturnType<typeof useAppearance>;
