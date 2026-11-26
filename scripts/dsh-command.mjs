// Type a slash command into the DSH desktop window (started with --remote-debugging-port=9333).
import {chromium} from 'playwright-core';
const text = process.argv[2];
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const page = browser.contexts()[0].pages()[0];
const box = page.locator('[contenteditable="true"], textarea').first();
await box.click();
await page.keyboard.type(text);
await page.waitForTimeout(400);
await page.keyboard.press('Enter');
await page.waitForTimeout(4000);
const tail = await page.evaluate(() => document.body.innerText.slice(-600));
console.log(tail);
await browser.close();
