import puppeteer from 'puppeteer-core';
import { readFileSync, mkdirSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const url = process.argv[2] ?? 'http://127.0.0.1:4173/';
const file = resolve(process.argv[3] ?? 'test_imbalanced.wav');
const dl = resolve('downloads'); mkdirSync(dl, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 900 });
const problems = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
const cdp = await page.createCDPSession();
await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
await page.goto(url, { waitUntil: 'networkidle0' });

const input = await page.$('#file-input');
await input.uploadFile(file);
await page.waitForFunction(() => document.querySelector('#render-label')?.textContent?.startsWith('Preview ready'), { timeout: 120000 });
const preview = await page.$eval('#render-label', (e) => e.textContent);
const stats = await page.$$eval('#stats-body tr', (rows) => rows.map((r) => [...r.children].map((c) => c.textContent).join(' | ')));
console.log('PREVIEW:', preview); console.log(stats.join('\n'));
await page.screenshot({ path: 'shot_preview.png', fullPage: true });

// Play briefly, toggle A/B, check no errors
await page.click('#play'); await new Promise((r) => setTimeout(r, 800));
await page.click('#ab'); await new Promise((r) => setTimeout(r, 300));
await page.click('#play');
// change preset to radio and wait for new preview
await page.select('#preset', 'radio');
await page.waitForFunction(() => document.querySelector('#render-label')?.textContent?.includes('−10.0 LUFS'), { timeout: 120000 });
console.log('RADIO PREVIEW:', await page.$eval('#render-label', (e) => e.textContent));
// undo back to streaming
await page.click('#undo');
await page.waitForFunction(() => document.querySelector('#preset').value === 'streaming');

await page.click('#export');
await page.waitForSelector('#qc:not([hidden])', { timeout: 180000 });
const qc = await page.$$eval('#qc-list li', (l) => l.map((x) => x.textContent));
console.log('QC SUMMARY:', await page.$eval('#qc-summary', (e) => e.textContent));
console.log(qc.join('\n'));
await new Promise((r) => setTimeout(r, 1500));
console.log('DOWNLOADS:', readdirSync(dl));
await page.screenshot({ path: 'shot_export.png', fullPage: true });

// axe-core accessibility audit (WCAG 2.2 AA + Section 508 rules)
const nProblems = problems.length;
await page.evaluate(readFileSync('node_modules/axe-core/axe.min.js', 'utf8'));
const axe = await page.evaluate(async () => {
  if (!window.axe) return null;
  const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'section508', 'best-practice'] } });
  return { violations: r.violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, help: v.help, t: v.nodes.slice(0, 2).map((n) => n.target.join(' ')) })), passes: r.passes.length };
});
console.log('AXE:', JSON.stringify(axe, null, 1));
console.log('CONSOLE PROBLEMS (app):', problems.slice(0, nProblems));
console.log('CONSOLE PROBLEMS (during axe):', problems.slice(nProblems).length);
await browser.close();
