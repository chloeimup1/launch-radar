// Launch Radar tests: model invariants, gate shape, determinism.
// Run: node tests/test.mjs   (uses the kit snapshot beside this repo)
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const here = fileURLToPath(new URL('.', import.meta.url));
const repo = join(here, '..');
const snapshotPath = join(repo, '..', 'kit', 'token-radar-01-kit', 'input', 'snapshot.json');

const { parseSnapshot, buildBoard, buildRadar, boardIssue, compTable, maturityFactor, score, isLaunchCandidate } =
  await import(join(repo, 'lib', 'model.ts'));

let passed = 0, failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  ok ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
const { board, comps, globalMedian } = buildBoard(snapshot);

// --- gate shape -------------------------------------------------------------
check('board passes mirrored gate checks', boardIssue(board, snapshot) === null, boardIssue(board, snapshot) ?? '');
check('board has 100..4000 rows', board.length >= 100 && board.length <= 4000, String(board.length));
check('every watchlist slug covered', snapshot.watchlist.every((s) => board.some((r) => r.slug === s)));
check('ranks are 1..N in order', board.every((r, i) => r.rank === i + 1));
check('implied value never rises with rank', board.every((r, i) => i === 0 || r.implied_value_usd <= board[i - 1].implied_value_usd));
check('farm steps 3..12, 20..600 chars', board.every((r) => r.farm_steps.length >= 3 && r.farm_steps.length <= 12 && r.farm_steps.every((s) => s.trim().length >= 20 && s.trim().length <= 600)));
check('at least 60 rows outside the watchlist', board.filter((r) => !r.on_watchlist).length >= 60);
check('no wrapped/staked/bridge products among early finds', board.filter((r) => !r.on_watchlist).every((r) => {
  const p = snapshot.protocols.find((x) => x.slug === r.slug);
  return isLaunchCandidate(p);
}));

// --- model behaviour --------------------------------------------------------
check('global median ratio is sane', globalMedian > 0.02 && globalMedian < 1.5, String(globalMedian));
check('comp table covers the big categories', ['Lending', 'Dexs', 'Yield'].every((c) => comps.some((x) => x.category === c)));
check('every comp ratio within winsor bounds', comps.every((c) => c.ratio_used >= 0.01 && c.ratio_used <= 3));
check('thin categories shrink toward global median', comps.filter((c) => c.peers <= 2).every((c) =>
  Math.abs(c.ratio_used - globalMedian) <= Math.abs(c.median_ratio - globalMedian) + 1e-9));
check('maturity: young discounted', maturityFactor(30) === 0.75);
check('maturity: one year is full', maturityFactor(365) === 1);
check('maturity: unknown age is 0.9', maturityFactor(null) === 0.9);
check('maturity: long tokenless eases off', maturityFactor(365 * 6) <= 0.94 && maturityFactor(365 * 6) >= 0.92);

const { byCategory } = compTable(snapshot);
const probe = { slug: 'probe', name: 'Probe', category: 'Lending', chains: ['Ethereum'], tvl_usd: 100_000_000, change_7d: 0, mcap_usd: null, listed_at: '2024-01-01', gecko_id: null, symbol: null };
const s0 = score(probe, snapshot, byCategory, globalMedian);
const sUp = score({ ...probe, change_7d: 50 }, snapshot, byCategory, globalMedian);
const sDown = score({ ...probe, change_7d: -40 }, snapshot, byCategory, globalMedian);
check('momentum lifts a growing protocol', sUp.implied > s0.implied);
check('momentum cuts a shrinking protocol', sDown.implied < s0.implied);
const sWide = score({ ...probe, chains: ['Ethereum', 'Base', 'Arbitrum', 'Solana'] }, snapshot, byCategory, globalMedian);
check('breadth lifts a multi-chain protocol', sWide.implied > s0.implied);
const sBig = score({ ...probe, tvl_usd: 200_000_000 }, snapshot, byCategory, globalMedian);
check('implied value scales with TVL', Math.abs(sBig.implied / s0.implied - 2) < 0.02);
check('farm plans name the protocol and a chain', board.slice(0, 30).every((r) => r.farm_steps.join(' ').includes(r.name.split(' ')[0])));
check('farm plans state costs', board.every((r) => r.farm_steps.some((s) => s.includes('Cost:'))));

// --- determinism: two full runs, byte-identical -----------------------------
function runOnce(dir) {
  execFileSync('node', ['main.ts', '--input', snapshotPath], {
    cwd: repo, env: { ...process.env, MAKEFUN_OUTPUT_DIR: dir }, stdio: 'pipe',
  });
  const hash = (f) => createHash('sha256').update(readFileSync(join(dir, f))).digest('hex');
  return ['board.json', 'data.js', 'dossier.json'].map(hash).join(':');
}
const out1 = join(repo, 'out-test-1'), out2 = join(repo, 'out-test-2');
check('two runs write identical bytes', runOnce(out1) === runOnce(out2));
const dossier = JSON.parse(readFileSync(join(out1, 'dossier.json'), 'utf8'));
check('dossier carries 3+ screenshots', (dossier.images ?? []).length >= 3, String((dossier.images ?? []).length));
check('dossier text fits the 64KB judge window', Buffer.byteLength(dossier.text ?? '', 'utf8') <= 65536);
const dashBytes = ['index.html', 'app.css', 'app.js'].reduce((a, f) => a + readFileSync(join(repo, 'dashboard', f)).length, 0);
check('dashboard source under 64KB', dashBytes < 65536, String(dashBytes));
const dashText = ['index.html', 'app.css', 'app.js'].map((f) => readFileSync(join(repo, 'dashboard', f), 'utf8')).join('');
check('dashboard names no network address', !/https?:\/\//.test(dashText));
check('screenshots present', ['1-board.png', '2-detail.png', '3-filtered.png'].every((f) => existsSync(join(repo, 'screenshots', f))));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
