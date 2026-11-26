// Render the icon SVGs to the PNGs the app, the PWA manifest and the Android legacy icons use.
import {chromium} from 'playwright-core';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const svg = name => readFileSync(`${root}design/icon/${name}`, 'utf8');
const jobs = [
  ['dsh-mobile-icon-square.svg', 180, 'packages/app/public/icon-180.png'],
  ['dsh-mobile-icon.svg', 192, 'packages/app/public/icon-192.png'],
  ['dsh-mobile-icon.svg', 512, 'packages/app/public/icon-512.png'],
  ['dsh-mobile-icon-maskable.svg', 512, 'packages/app/public/icon-maskable-512.png'],
];
const browser = await chromium.launch({channel: 'chrome', headless: true});
const page = await browser.newPage();
for (const [name, size, out] of jobs) {
  await page.setViewportSize({width: size, height: size});
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(name).replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  await page.screenshot({path: `${root}${out}`, omitBackground: true, clip: {x: 0, y: 0, width: size, height: size}});
  console.log('wrote', out);
}
await browser.close();
