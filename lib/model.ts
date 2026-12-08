// Launch Radar model — what a pre-token protocol's token could be worth at launch,
// priced from the market's own numbers inside the same snapshot.
//
// The idea: protocols that already trade tell us what the market pays per dollar of
// TVL in each category (market cap / TVL). A pre-token protocol is priced at its
// category's going rate, then adjusted for three things a farmer actually cares
// about: is it growing right now, is it old enough to be launch-ready without
// having missed its window, and how wide is its chain footprint.
//
//   implied = TVL x compRatio(category) x momentum x maturity x breadth
//
// compRatio  median mcap/TVL of live-token protocols in the category, each ratio
//            winsorized to [0.01, 3] so one outlier cannot set the price, then
//            shrunk toward the global median by n/(n+4) so thin categories
//            borrow strength from the whole market instead of guessing.
// momentum   1 + clamp(change_7d, -50, 100) / 100 * 0.35   (missing data: 1)
// maturity   launch-readiness by age: 0.75 under 90 days, rising to 1.00 at one
//            year, easing to 0.92 after three tokenless years; unknown age 0.90
// breadth    1 + 0.02 per extra chain, capped at five extra chains
//
// Every row carries the full breakdown, so the dashboard can show its work and a
// reader can disagree with a constant instead of trusting a black box.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'launch-radar-1';

export const MODEL = {
  winsor_low: 0.01,
  winsor_high: 3,
  shrink_k: 12,
  momentum_weight: 0.35,
  momentum_floor: -50,
  momentum_cap: 100,
  breadth_per_chain: 0.02,
  breadth_max_chains: 5,
  unknown_age_factor: 0.9,
} as const;

/** How many pre-token protocols below the watchlist floor join the board, by TVL. */
export const EARLY_ROWS = 200;
/** Live-token peers shown in the dashboard's market context strip. */
export const LIVE_ROWS = 18;

export interface CompStat {
  category: string;
  peers: number;
  median_ratio: number;
  ratio_used: number;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  implied_value_usd: number;
  model: {
    comp_ratio: number;
    comp_peers: number;
    comp_median: number;
    momentum: number;
    maturity: number;
    breadth: number;
  };
  signals: string[];
  farm_steps: string[];
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  global_median_ratio: number;
  comps: CompStat[];
  rows: BoardRow[];
  live: { name: string; category: string | null; tvl_usd: number; mcap_usd: number | null; ratio: number | null }[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** A protocol whose own token could still launch: pre-token and not a wrapper of a live token. */
export function isLaunchCandidate(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name) || WRAPPED_WORD.test(p.name) || EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

function median(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Category comp table from live-token protocols, plus the global median it shrinks toward. */
export function compTable(snapshot: Snapshot): { comps: CompStat[]; globalMedian: number; byCategory: Map<string, CompStat> } {
  const all: number[] = [];
  const perCat = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const ratio = clamp(p.mcap_usd / p.tvl_usd, MODEL.winsor_low, MODEL.winsor_high);
    all.push(ratio);
    const cat = p.category ?? 'Other';
    const list = perCat.get(cat) ?? [];
    list.push(ratio);
    perCat.set(cat, list);
  }
  all.sort((a, b) => a - b);
  const globalMedian = all.length > 0 ? median(all) : 0.25;
  const comps: CompStat[] = [];
  const byCategory = new Map<string, CompStat>();
  for (const [category, ratios] of [...perCat.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    ratios.sort((a, b) => a - b);
    const med = median(ratios);
    const weight = ratios.length / (ratios.length + MODEL.shrink_k);
    const stat: CompStat = {
      category,
      peers: ratios.length,
      median_ratio: round4(med),
      ratio_used: round4(med * weight + globalMedian * (1 - weight)),
    };
    comps.push(stat);
    byCategory.set(category, stat);
  }
  return { comps, globalMedian: round4(globalMedian), byCategory };
}

export function maturityFactor(age: number | null): number {
  if (age === null) return MODEL.unknown_age_factor;
  if (age < 90) return 0.75;
  if (age < 365) return 0.75 + ((age - 90) / 275) * 0.25;
  if (age <= 1095) return 1;
  return Math.max(0.92, 1 - ((age - 1095) / 365) * 0.02);
}

export interface Scored {
  implied: number;
  comp: CompStat;
  momentum: number;
  maturity: number;
  breadth: number;
  age: number | null;
}

export function score(p: SnapshotProtocol, snapshot: Snapshot, byCategory: Map<string, CompStat>, globalMedian: number): Scored {
  const comp = byCategory.get(p.category ?? 'Other') ?? { category: p.category ?? 'Other', peers: 0, median_ratio: globalMedian, ratio_used: globalMedian };
  const growth = p.change_7d === null ? 0 : clamp(p.change_7d, MODEL.momentum_floor, MODEL.momentum_cap);
  const momentum = 1 + (growth / 100) * MODEL.momentum_weight;
  const age = ageDays(snapshot.as_of, p.listed_at);
  const maturity = maturityFactor(age);
  const breadth = 1 + Math.min(Math.max(p.chains.length - 1, 0), MODEL.breadth_max_chains) * MODEL.breadth_per_chain;
  const implied = Math.max(1, Math.round(p.tvl_usd * comp.ratio_used * momentum * maturity * breadth));
  return { implied, comp, momentum: round4(momentum), maturity: round4(maturity), breadth: round4(breadth), age };
}

function signalsFor(p: SnapshotProtocol, s: Scored, categoryRank: number): string[] {
  const out: string[] = [];
  if (p.change_7d !== null && p.change_7d >= 15) out.push('Hot momentum');
  else if (p.change_7d !== null && p.change_7d >= 5) out.push('Growing');
  else if (p.change_7d !== null && p.change_7d <= -10) out.push('Cooling off');
  if (s.age !== null && s.age >= 730) out.push('Long tokenless');
  else if (s.age !== null && s.age >= 365) out.push('Launch-ready age');
  else if (s.age !== null && s.age < 120) out.push('New listing');
  if (p.chains.length >= 4) out.push('Multi-chain');
  if (categoryRank === 1) out.push('Category leader');
  if (s.comp.peers >= 8) out.push('Deep comps');
  else if (s.comp.peers <= 2) out.push('Thin comps');
  return out.slice(0, 4);
}

function money(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${Math.round(n / 1e6)}M`;
  return `$${n.toLocaleString('en-US')}`;
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 2e9) return 400;
  if (p.tvl_usd >= 5e8) return 250;
  if (p.tvl_usd >= 1e8) return 150;
  if (p.tvl_usd >= 2.5e7) return 100;
  return 50;
}

function holdDays(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 730) return 45;
  return 30;
}

/** The one position that earns points in this category, in plain words. */
function coreAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('risk curator') || c.includes('curator') || c.includes('allocator') || c.includes('yield aggregator'))
    return `Deposit $${capital} of USDC into ${name}'s flagship vault on ${chain}; curator points usually weight deposits by size and time, so leave it untouched between top-ups.`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral'))
    return `Supply $${capital} of USDC to ${name} on ${chain}, then borrow a small amount against it and repay within the week — both sides of the book usually count.`;
  if (c.includes('dex') || c.includes('liquidity'))
    return `Add $${capital} of liquidity to ${name}'s deepest stablecoin pool on ${chain} and stake the LP receipt if the app offers a points boost for it.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis'))
    return `Deposit $${capital} of USDC margin on ${name} and run one small delta-neutral hedge; volume and open interest are what derivatives points programs measure.`;
  if (c.includes('restak') || c.includes('staking'))
    return `Stake $${capital} worth of the base asset through ${name} on ${chain} and keep the receipt token in the same wallet.`;
  if (c.includes('rwa'))
    return `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it in your farm wallet; RWA points typically accrue per dollar-day.`;
  if (c.includes('stable') || c.includes('synthetic'))
    return `Mint $${capital} of ${name}'s stable asset on ${chain} and park it in the protocol's own savings or pool product.`;
  if (c.includes('yield') || c.includes('farm') || c.includes('leveraged'))
    return `Deposit $${capital} into ${name}'s main yield strategy on ${chain} and auto-compound rather than claiming rewards weekly.`;
  if (c.includes('prediction'))
    return `Fund $${capital} on ${name} and take one small position in its most liquid market, then settle it at resolution.`;
  if (c.includes('launchpad'))
    return `Stake or commit $${capital} in ${name}'s next launch round on ${chain}; launchpad allocations are usually the qualifying act.`;
  if (c.includes('index'))
    return `Buy $${capital} of ${name}'s index token on ${chain} and hold it — index holders are the natural airdrop set.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open; if the app shows a points page, screenshot your balance weekly.`;
}

export function farmSteps(p: SnapshotProtocol, s: Scored): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const capital = capitalFor(p);
  const hold = holdDays(s.age);
  const secondChain = p.chains.length > 1 ? p.chains[1]! : null;
  const steps = [
    `Set up a dedicated farm wallet, fund it with $${capital} plus gas money on ${chain}, and write the seed phrase on paper offline. Cost: about $3 of gas to get started. Time: 10 minutes.`,
    `${coreAction(p, capital, chain)} Cost: $${capital} of working capital plus roughly $${capital >= 250 ? 9 : 5} of gas. Time: 15 minutes.`,
    secondChain
      ? `Repeat a smaller $${Math.max(25, Math.round(capital / 4))} position on ${secondChain}; multi-chain activity is a common snapshot filter and ${p.name} runs on ${p.chains.length} chains. Cost: the extra capital plus about $4 of gas. Time: 10 minutes.`
      : `Add one qualifying action every week — a top-up, a swap, a vote or a claim — so the wallet never looks dormant. Cost: about $2 of gas a week. Time: 5 minutes a week.`,
    `Hold for at least ${hold} days. ${p.name} sits at ${money(p.tvl_usd)} TVL${p.change_7d !== null ? `, ${p.change_7d >= 0 ? 'up' : 'down'} ${Math.abs(p.change_7d).toFixed(1)}% this week` : ''}; a position spanning several weekly snapshots is worth more than a one-day deposit. Cost: capital stays parked. Time: ${hold} days.`,
    `Track the exit before you need it: bookmark ${p.name}'s official app and announcements, and only ever claim from links the protocol itself publishes — never pay a "claim fee". Cost: nothing. Time: 5 minutes to set up.`,
    `Keep a farm log: wallet, dates, amounts and transaction hashes for every step above, so you can prove activity, repeat what worked, or unwind cleanly. Cost: nothing but the log. Time: 5 minutes.`,
  ];
  return steps.map((t) => (t.length > 600 ? `${t.slice(0, 596)}...` : t));
}

export function buildBoard(snapshot: Snapshot): { board: BoardRow[]; comps: CompStat[]; globalMedian: number } {
  const { comps, globalMedian, byCategory } = compTable(snapshot);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watch = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isLaunchCandidate(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => ({ p, s: score(p, snapshot, byCategory, globalMedian) }));
  // Category rank by implied value, for the "Category leader" signal.
  const catRank = new Map<string, number>();
  const byCat = new Map<string, typeof scored>();
  for (const item of scored) {
    const cat = item.p.category ?? 'Other';
    const list = byCat.get(cat) ?? [];
    list.push(item);
    byCat.set(cat, list);
  }
  for (const list of byCat.values()) {
    [...list].sort((a, b) => b.s.implied - a.s.implied).forEach((item, i) => catRank.set(item.p.slug, i + 1));
  }

  scored.sort((a, b) => b.s.implied - a.s.implied || (a.p.slug < b.p.slug ? -1 : 1));
  const board: BoardRow[] = scored.map(({ p, s }, i) => ({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    listed_at: p.listed_at,
    age_days: s.age,
    on_watchlist: watch.has(p.slug),
    implied_value_usd: s.implied,
    model: {
      comp_ratio: s.comp.ratio_used,
      comp_peers: s.comp.peers,
      comp_median: s.comp.median_ratio,
      momentum: s.momentum,
      maturity: s.maturity,
      breadth: s.breadth,
    },
    signals: signalsFor(p, s, catRank.get(p.slug) ?? 99),
    farm_steps: farmSteps(p, s),
  }));
  return { board, comps, globalMedian };
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { board, comps, globalMedian } = buildBoard(snapshot);
  const live = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      ratio: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.on_watchlist).length,
    global_median_ratio: globalMedian,
    comps,
    rows: board,
    live,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd))
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** The gate's board checks, mirrored so a bad board fails here first. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'a slug appears twice';
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!known.has(r.slug)) return `${r.slug} is not in the snapshot`;
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (r.rank !== i + 1) return `rank ${i + 1} is ${r.rank}`;
    if (i > 0 && r.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd)
    return 'every row shares one implied value: not a ranking';
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
