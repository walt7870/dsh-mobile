// Viewport-by-viewport screenshots of the home page for a design review.
import {chromium} from 'playwright-core';
const out = process.argv[2];
const base = process.env.RELAY ?? 'http://127.0.0.1:18930/dsh';
const UA = {android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36'};
const browser = await chromium.launch({channel: 'chrome', headless: true});
for (const [name, opts, h] of [['d', {viewport: {width: 1440, height: 900}}, 900], ['m', {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, userAgent: UA.android}, 844]]) {
  const ctx = await browser.newContext({deviceScaleFactor: 1, locale: 'zh-CN', ...opts});
  const page = await ctx.newPage();
  await page.goto(`${base}/`);
  await page.waitForTimeout(800);
  const total = await page.evaluate(() => document.documentElement.scrollHeight);
  let i = 0;
  for (let y = 0; y < total; y += h - 60) {
    await page.evaluate(v => window.scrollTo(0, v), y);
    await page.waitForTimeout(250);
    await page.screenshot({path: `${out}/r-${name}-${String(i++).padStart(2, '0')}.png`});
  }
  console.log(name, 'pages', i, 'height', total);
  await ctx.close();
}
await browser.close();
