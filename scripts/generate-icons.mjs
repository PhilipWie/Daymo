// Makes the PNG icons from `public/icons/icon.svg` with the Chromium of the
// browser tests. Run `node scripts/generate-icons.mjs` after changing the SVG.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";

const folder = new URL("../public/icons/", import.meta.url);
const svg = await readFile(new URL("icon.svg", folder), "utf8");
// Maskable icons and iOS cut the shape themselves, so the background fills all.
// The mark lies within the safe zone of a maskable icon.
const fullBleed = svg.replace(' rx="156"', "");
if (fullBleed === svg) throw new Error("The background has no rounded corners to remove.");

const icons = [
  ["icon-192.png", 192, svg],
  ["icon-512.png", 512, svg],
  ["icon-maskable-512.png", 512, fullBleed],
  ["apple-touch-icon.png", 180, fullBleed],
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, size, source] of icons) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw}</style>${source}`);
  await page.screenshot({ path: fileURLToPath(new URL(name, folder)), omitBackground: true });
}
await browser.close();
