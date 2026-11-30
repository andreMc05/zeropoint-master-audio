import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const b = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const p = await b.newPage(); await p.setViewport({ width: 1280, height: 900 });
await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
await p.goto(process.env.APP_URL ?? 'http://127.0.0.1:4173/', { waitUntil: 'networkidle0' });
await (await p.$('#file-input')).uploadFile(resolve(process.argv[2] ?? 'test_imbalanced.wav'));
await p.waitForFunction(() => document.querySelector('#render-label')?.textContent?.startsWith('Preview ready'), { timeout: 120000 });
await p.screenshot({ path: 'shot_dark.png', clip: { x: 0, y: 0, width: 1280, height: 1200 } });
await p.evaluate(readFileSync('node_modules/axe-core/axe.min.js', 'utf8'));
const r = await p.evaluate(async () => (await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2aa', 'wcag22aa', 'section508'] } })).violations.map((v) => v.id + ':' + v.nodes.length));
console.log('dark axe violations:', r);
// keyboard-only: tab order reaches Choose file first after skip link
await p.keyboard.press('Tab'); console.log('1st tab:', await p.evaluate(() => document.activeElement.textContent.trim()));
await p.keyboard.press('Tab'); console.log('2nd tab:', await p.evaluate(() => document.activeElement.textContent.trim()));
await b.close();
