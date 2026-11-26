// Load timing of the home page (cold cache), desktop and a throttled phone profile.
import {chromium} from 'playwright-core';
const url = process.argv[2] ?? 'https://www.niuwancheng.cn/dsh/';
const browser = await chromium.launch({channel: 'chrome', headless: true});
for (const [name, opts, net] of [
  ['desktop', {viewport: {width: 1440, height: 900}}, null],
  ['phone-4g', {viewport: {width: 390, height: 844}, isMobile: true}, {latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8}],
]) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', {cacheDisabled: true});
  if (net) await cdp.send('Network.emulateNetworkConditions', {offline: false, ...net});
  if (net) await cdp.send('Emulation.setCPUThrottlingRate', {rate: 4});
  let bytes = 0;
  const reqs = [];
  page.on('response', async r => {
    const len = Number((await r.allHeaders())['content-length'] ?? 0);
    reqs.push(`${r.status()} ${r.url().replace(/^https?:\/\/[^/]+/, '')} ${(await r.allHeaders())['content-encoding'] ?? ''}`);
  });
  cdp.on('Network.loadingFinished', e => (bytes += e.encodedDataLength));
  await page.addInitScript(() => {
    window.__lcp = 0;
    new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({type: 'largest-contentful-paint', buffered: true});
  });
  const t0 = Date.now();
  await page.goto(url, {waitUntil: 'load'});
  await page.waitForSelector('h1, .auth, .screen', {timeout: 30000});
  const ready = Date.now() - t0;
  await page.waitForTimeout(1500);
  const m = await page.evaluate(() => {
    const n = performance.getEntriesByType('navigation')[0];
    const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime;
    return {ttfb: Math.round(n.responseStart), dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), fcp: Math.round(fcp ?? 0), lcp: Math.round(window.__lcp)};
  });
  console.log(name, JSON.stringify({...m, contentVisibleMs: ready, transferredKB: Math.round(bytes / 1024)}));
  console.log('  ' + reqs.join('\n  '));
  await ctx.close();
}
await browser.close();
