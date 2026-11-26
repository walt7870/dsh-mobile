import {chromium} from 'playwright-core';
const [out] = process.argv.slice(2);
const base = process.env.RELAY ?? 'http://127.0.0.1:18930/dsh';
const browser = await chromium.launch({channel: 'chrome', headless: true});
for (const [name, opts] of [['desktop', {viewport: {width: 1366, height: 900}}], ['mobile', {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true}], ['desktop-dark', {viewport: {width: 1366, height: 900}, colorScheme: 'dark'}]]) {
  const ctx = await browser.newContext({deviceScaleFactor: 1, locale: 'zh-CN', ...opts});
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('requestfailed', r => errors.push('failed ' + r.url()));
  page.on('response', r => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
  await page.goto(`${base}/`);
  await page.waitForTimeout(500);
  await page.screenshot({path: `${out}/site-${name}.png`, fullPage: true});
  console.log(name, JSON.stringify(errors));
  await ctx.close();
}
await browser.close();
