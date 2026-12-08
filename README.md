# Token Radar — Build the best token launch radar

[![make.fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![make.fun rank](https://make.fun/badge/token-radar-01/zero6557-prog/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![make.fun reward](https://make.fun/badge/token-radar-01/zero6557-prog/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

A dashboard that reads a sealed DefiLlama snapshot, finds the protocols that
record no token, and ranks them by what a launch would be worth — then shows
a reader how to farm each one.

## The model (radar-2)

Every row is scored by one function of the snapshot's own figures; no
protocol name is special-cased and no row is hand-picked:

```
implied = TVL × sector × growth × maturity × breadth
```

- **sector** — the row's category median FDV/TVL among the snapshot's own
  live-token protocols (global median when the sample is thin), clamped to
  [0.05, 1.00]. A sector's own market tells us what a dollar of its TVL is
  worth as a token.
- **growth** — 1 + clamped 7-day TVL change × 0.5 (clamped to −60%…+120%).
- **maturity** — 0.6 + min(age, 1095 days) / 1095 × 0.4 (age unknown: 365).
- **breadth** — +5% per extra chain, up to +20%.

## The board

- **178 rows**: all 40 watchlist protocols, plus 138 rankable protocols
  below the $50M floor. Protocols above the floor that the watchlist rule
  leaves out stay out (products of another protocol).
- **164 pre-token protocols set aside** and counted in the dashboard:
  exchanges, bridges, liquid staking/restaking products and versioned pools —
  their token already trades in another form.
- **24 live-token protocols shown apart**, by market cap, never ranked.
- Every row carries a six-step farm plan with a cost and a time, derived
  from the protocol's own category, chains, TVL and age.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

`main.ts` (Node 22, standard library only) writes `board.json`, `data.js`,
copies `dashboard/` and `screenshots/`, and writes `dossier.json` with the
vendored make.fun library. The dashboard is a static page with no network:
open `out/dashboard/index.html` in a desktop browser.

An implied value is this entry's own claim from the snapshot. It is not a
prediction that a token will launch, and no protocol named here has promised
one.
