// Render assets/icon.svg to a 1024 px PNG with the installed Edge (playwright-core), for `tauri icon`.
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
const svg = readFileSync(new URL('../assets/icon.svg', import.meta.url), 'utf8');
const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
await page.setContent(`<style>html,body{margin:0;background:transparent}</style>${svg.replace('<svg ', '<svg width="1024" height="1024" ')}`);
await page.screenshot({ path: new URL('../assets/icon.png', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'), omitBackground: true });
await browser.close();
