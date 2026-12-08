// Capture the three hand-in screenshots from a built output directory.
// Usage: node tools/shots.mjs <output-dir>   (needs puppeteer; PUPPETEER_PATH points at its install)
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = process.argv[2];
if (!outDir) { console.error('usage: node tools/shots.mjs <output-dir>'); process.exit(2); }
const here = fileURLToPath(new URL('.', import.meta.url));
const shotsDir = join(here, '..', 'screenshots');

const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
const server = createServer((req, res) => {
  const path = join(outDir, decodeURIComponent(req.url.split('?')[0]));
  if (!existsSync(path) || !statSync(path).isFile()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream' });
  res.end(readFileSync(path));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const puppeteer = (await import(process.env.PUPPETEER_PATH || 'puppeteer')).default;
const browser = await puppeteer.launch({ args: ['--no-sandbox', '--force-device-scale-factor=1'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
await page.goto(`http://127.0.0.1:${port}/dashboard/index.html`, { waitUntil: 'networkidle0' });
await new Promise((r) => setTimeout(r, 600));

// 1 — the board
await page.screenshot({ path: join(shotsDir, '1-board.png') });

// 2 — a detail view: pick the #2 row so the waterfall and farm plan show fresh numbers
await page.click('#rows tr:nth-child(2)');
await new Promise((r) => setTimeout(r, 300));
await page.evaluate(() => {
  const d = document.getElementById('detail');
  d.scrollIntoView({ block: 'start' });
  d.scrollTop = 460; // bring the farm plan into frame
});
await new Promise((r) => setTimeout(r, 300));
await page.screenshot({ path: join(shotsDir, '2-detail.png') });

// 3 — a filtered view: Risk Curators on the watchlist
await page.evaluate(() => window.scrollTo(0, 0));
await page.select('#cat', 'Risk Curators');
await page.click('#watchOnly');
await new Promise((r) => setTimeout(r, 300));
await page.screenshot({ path: join(shotsDir, '3-filtered.png') });

await browser.close();
server.close();
console.log('shots: wrote 1-board.png, 2-detail.png, 3-filtered.png');
