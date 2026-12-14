#!/usr/bin/env node
// 校验 Markdown 中的相对链接，避免文档归档或重命名后留下断链。
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const skipped = new Set([
  "node_modules",
  ".git",
  "dist",
  "target",
  "gen",
  ".pnpm-store",
]);
const markdown = [];
function walk(directory) {
  for (const name of readdirSync(directory)) {
    // .dsh 是根目录的本地工具工作区，不属于 Z.Env 文档。
    if (skipped.has(name) || (directory === root && name === ".dsh")) continue;
    const path = join(directory, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (name.endsWith(".md")) markdown.push(path);
  }
}
walk(root);

const markdownLink = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const htmlLink = /<(?:a|img)\b[^>]*?\s+(?:href|src)\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>/gi;
function prose(file) {
  let fence;
  return readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter((line) => {
      const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (fence) {
        if (mark?.[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) {
          fence = undefined;
        }
        return false;
      }
      if (!mark) return true;
      fence = mark[1];
      return false;
    })
    .join("\n");
}
const anchors = new Map();
function hasAnchor(file, anchor) {
  if (!anchors.has(file)) {
    const text = prose(file);
    const ids = new Set();
    for (const match of text.matchAll(/^ {0,3}#{1,6}\s+(.+?)\s*$/gm)) {
      const slug = match[1]
        .replace(/\s+#+[ \t]*$/, "")
        .replace(/<[^>]+>|\[([^\]]+)\]\([^)]+\)/g, (_, label) => label ?? "")
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}_\-\s]/gu, "")
        .replace(/\s/g, "-");
      if (!slug) continue;
      let id = slug;
      for (let n = 1; ids.has(id); n++) id = slug + "-" + n;
      ids.add(id);
    }
    for (const match of text.matchAll(/<[a-z][^>]*?\s+(?:id|name)=(?:"([^"]+)"|'([^']+)')[^>]*>/gi)) {
      ids.add(match[1] ?? match[2]);
    }
    anchors.set(file, ids);
  }
  return anchors.get(file).has(anchor);
}
function decode(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}
const broken = [];
let checked = 0;
for (const file of markdown) {
  // 保留标题文字、跳过示例代码；站外 URL 不由此脚本校验。
  const text = prose(file).replace(/`[^`\n]*`/g, "");
  const raw = [
    ...Array.from(text.matchAll(markdownLink), (m) => m[1]),
    ...Array.from(text.matchAll(htmlLink), (m) => m[1] ?? m[2]),
  ];
  for (const target of raw) {
    if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(target)) continue;
    const [name, fragment = ""] = target.replace(/^<|>$/g, "").split("#", 2);
    const local = decode(name.split("?", 1)[0]);
    if (!local && !fragment) continue;
    const path = !local ? file : local.startsWith("/") ? join(root, local) : resolve(dirname(file), local);
    checked += 1;
    if (!existsSync(path) || (fragment && path.endsWith(".md") && !hasAnchor(path, decode(fragment)))) {
      broken.push(`${relative(root, file)} -> ${target}`);
    }
  }
}
if (broken.length > 0) {
  console.error(`文档链接检查失败：${broken.length} 个断链`);
  for (const item of broken) console.error(`  ${item}`);
  process.exit(1);
}
console.log(
  `文档链接检查通过：${markdown.length} 个 Markdown 文件、${checked} 个相对链接`,
);
