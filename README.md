# Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/chloeimup1/launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/chloeimup1/launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Which pre-token protocols are worth farming, and what would their token be worth if it launched today?

Launch Radar reads a frozen DefiLlama snapshot (758 protocols, 40 of them on the pre-token watchlist) and prices every launch candidate at the rate the market already pays for TVL in its category. The output is a ranked board of 178 protocols, a dashboard that shows its work for every row, and a concrete farm plan — steps, costs, timelines — for each one.

## The model

Protocols whose token already trades are the yardsticks. For each category, the radar takes the median market-cap-to-TVL ratio of its live-token protocols, trims outliers (every ratio is winsorized to [0.01, 3]), and shrinks thin categories toward the global median so a category with two peers cannot set a wild price on its own. A pre-token protocol is then priced at its category's rate and adjusted:

```
implied = TVL × comp ratio × momentum × maturity × breadth
```

- **Momentum** — the 7-day TVL change, clamped to [-50%, +100%] and weighted at 0.35. A protocol gathering TVL this week is priced like it.
- **Maturity** — launch readiness by age. Under 90 days: ×0.75. Rising to ×1.00 at one year. After three tokenless years, a gentle haircut to ×0.92 — some windows close.
- **Breadth** — +2% per extra chain (up to five). More chains, more surfaces for a snapshot to catch.

Every row in `board.json` carries its four numbers, and the dashboard's detail view draws them as a waterfall, so any ranking can be argued with rather than trusted. Wrapped, staked, bridged and versioned products of live tokens are excluded from the early finds — WBTC is not waiting on a launch. The watchlist is covered in full; below its $50M floor the radar adds the largest remaining launch candidates (138 of them in this snapshot, for 178 rows in all), because the floor is where the house started reading, not where a farmer should stop.

## Farm plans

Each plan is built from the protocol's own record: the position that earns points in its category (a curator vault deposit is not a perps hedge), capital sized to the protocol's TVL, a second-chain step when the protocol runs on several chains, a hold window matched to its age, and the unglamorous steps that matter — a dedicated wallet, an official-links-only claim rule, and a farm log. Every step states what it costs and how long it takes.

## Running it

Node 22, no dependencies, no network:

```
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json
```

That writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` to the output directory. Open `out/dashboard/index.html` through any static file server to explore the board. The run is deterministic: the same snapshot writes byte-identical output every time.

Tests (model invariants, gate shape, determinism):

```
node tests/test.mjs
```

## Layout

- `main.ts` — entry point: snapshot in, board + dashboard + dossier out
- `lib/model.ts` — the pricing model, farm plans, and the gate's board checks mirrored
- `dashboard/` — the static page (board, detail view, filters, market context)
- `screenshots/` — the board, a detail view, and a filtered view
- `vendor/makefun-board.ts` — make.fun's dossier library, copied unchanged from the kit

## Honest limits

Implied value is a claim about launch-day worth if the record froze today. It does not predict whether a token launches, or when, and a category rate built from two peers is a weaker claim than one built from fifteen — the dashboard says which is which. Farm plans are positioning, not financial advice; capital in any protocol can be lost.

MIT licensed.

---

<sub>Entered on [make.fun](https://make.fun/?ref=1zmg5396&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
