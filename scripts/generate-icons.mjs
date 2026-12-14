// 所有平台从同一张透明 SVG 原图生成，前端只打包缩小后的图标。
import { run } from "@tauri-apps/cli";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../assets/zenv-icon.png", import.meta.url));
const web = fileURLToPath(new URL("../public/zenv-icon.png", import.meta.url));
const output = fileURLToPath(new URL("../src-tauri/icons/", import.meta.url));
const vector = fileURLToPath(new URL("../assets/zenv-icon.svg", import.meta.url));
let png;

const work = mkdtempSync(join(tmpdir(), "zenv-icons-"));
const write = (name, data) => writeFileSync(join(work, name), data);
const render = (input, platform) => run(["icon", input, "--output", join(work, platform)]);

// 让 Tauri 渲染不同平台需要的透明留白，避免系统蒙版裁掉猫耳和尾巴。
function framed(size) {
  const offset = (1024 - size) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
    width="1024" height="1024" viewBox="0 0 1024 1024">
    <image x="${offset}" y="${offset}" width="${size}" height="${size}"
      xlink:href="data:image/png;base64,${png}"/>
  </svg>`;
}

// Tauri 每次生成的 ICNS 图层顺序可能不同。相同的图层保留原文件，避免无意义的二进制变更。
function sameIcns(source, target) {
  if (!existsSync(target)) return false;
  const current = readFileSync(target);
  const next = readFileSync(source);
  if (current.length !== next.length || !current.subarray(0, 8).equals(next.subarray(0, 8))) {
    return false;
  }
  for (let start = 8; start < next.length;) {
    const end = start + next.readUInt32BE(start + 4);
    if (end < start + 8 || end > next.length || !current.includes(next.subarray(start, end))) {
      return false;
    }
    start = end;
  }
  return true;
}

try {
  await run(["icon", vector, "--output", work, "--png", "1024"]);
  cpSync(join(work, "1024x1024.png"), source);
  png = readFileSync(source).toString("base64");
  write("padded.svg", framed(896));
  write("foreground.svg", framed(560));
  write(
    "padded.json",
    JSON.stringify({ default: "padded.svg", android_fg: "foreground.svg", bg_color: "#f4f0ff" }),
  );

  await render(source, "desktop");
  await render(join(work, "padded.json"), "padded");
  cpSync(join(work, "desktop", "128x128.png"), web);
  for (const name of readdirSync(join(work, "desktop"))) {
    const padded = ["icon.icns", "android", "ios"].includes(name);
    const from = join(work, padded ? "padded" : "desktop", name);
    const to = join(output, name);
    if (name === "icon.icns" && sameIcns(from, to)) continue;
    cpSync(from, to, { recursive: true });
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
