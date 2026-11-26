// Screenshots of the one-page home as Android, iPhone and desktop visitors.
import {chromium} from 'playwright-core';
const out = process.argv[2];
const base = process.env.RELAY ?? 'http://127.0.0.1:18930/dsh';
const UA = {
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36',
  ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  app: 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0 Mobile Safari/537.36 DSHMobileApp/1.0.0',
};
const browser = await chromium.launch({channel: 'chrome', headless: true});
const runs = [
  ['android', {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, userAgent: UA.android}],
  ['ios', {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, userAgent: UA.ios}],
  ['app', {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, userAgent: UA.app}],
  ['desktop', {viewport: {width: 1366, height: 900}}],
];
for (const [name, opts] of runs) {
  const ctx = await browser.newContext({deviceScaleFactor: 1, locale: 'zh-CN', ...opts});
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('response', r => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
  await page.goto(`${base}/`);
  await page.waitForSelector('.auth-card, .site-hero');
  await page.waitForTimeout(600);
  await page.screenshot({path: `${out}/home-${name}.png`, fullPage: name !== 'app'});
  if (name === 'android') {
    await page.click('.inline-actions >> text=注册账号');
    await page.fill('#email', 'someone@example.com');
    await page.click('text=发送验证码');
    await page.waitForTimeout(1500);
    await page.screenshot({path: `${out}/home-register.png`});
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.scrollTo(0, 1600));
    await page.waitForTimeout(400);
    await page.screenshot({path: `${out}/home-android-bar.png`});
  }
  console.log(name, JSON.stringify(errors));
  await ctx.close();
}
const ctx = await browser.newContext({viewport: {width: 390, height: 844}});
const page = await ctx.newPage();
const r = await page.goto(`${base}/app/`);
console.log('/app/ ->', page.url(), r.status());
const apk = await page.request.head(`${base}/download/dsh-mobile.apk`);
console.log('apk', apk.status(), apk.headers()['content-type'], apk.headers()['content-disposition']);
await browser.close();
