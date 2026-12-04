# Texas Hold'em Online Equity Calculator

English | [简体中文](README.zh.md)

## 🚀 [Try the Live Demo →](https://ahbencat.github.io/poker_calculator/)

**Poker odds / win-rate calculator for Texas Hold'em (NLHE)** — pick hole cards and
community cards for 2–10 players and get each player's win / tie / lose probabilities
in real time. When every player's hole cards are complete, win probabilities come
from **exact enumeration** (preflop included, no sampling error); otherwise the
missing cards are filled by **Monte Carlo** sampling. Everything runs 100% in the browser as
**vanilla JavaScript** — zero dependencies, no build step, works offline
(double-click `index.html`). The UI supports both English and Chinese
(toggle in the top bar).

> - Implementation details and flowcharts of the core algorithms (mode selection, 7-card
>   evaluator, exact enumeration, Monte Carlo) — see
>   [docs/algorithm.md](docs/algorithm.md) (Chinese)
> - Dependency inventory and toolchain requirements — see
>   [docs/dependencies.md](docs/dependencies.md) (Chinese)

## Features

- **Add / remove players** (2 min, 10 max); once calculation is active, every player
  participates, so adding/removing players and picking an empty player's first card
  correctly triggers recalculation
- **Calculation gate**: selecting any single hole card starts the calculation; an
  empty table (or board cards only) waits. All players participate — missing hole
  cards are sampled, while selected cards stay fixed
- **Exact hole cards**: 52-card picker, used cards are automatically greyed out globally
- **Optional community cards**: works at any street (flop / turn / river);
  undealt cards are auto-completed
- **Automatic exact / Monte Carlo selection**:
  - Every player's hole cards complete → **exact enumeration** (including preflop,
    results are exact)
  - Any missing hole card → **Monte Carlo** samples the unknown holes and board cards;
    the displayed win rate is an estimate with an SE interval
  - Heavy exact enumerations (preflop) → a 100ms Monte Carlo preview first, then a
    seamless swap to the exact result
- **Reproducible Monte Carlo**: the header has a **Fixed seed** switch (on by
  default) and a **Monte Carlo random seed** field (default 1025). With the switch
  on, every Monte Carlo calculation runs exactly 50,000 simulations, so the same
  input always gives the same numbers; switch it off for a fresh random seed and
  time/accuracy-based stopping
- **Bilingual UI**: Chinese / English toggle in the top bar; the choice is remembered
- **Poker table UI**: authentic card faces (portrait white cards with rank top-left,
    suit bottom-right), green felt table with wood-rail community card area;
    mobile-portrait first (single column, bottom-sheet card picker, ≥44px touch targets)

## Screenshots

| Desktop | Mobile |
|---|---|
| ![Desktop layout: A♠A♥ vs K♦K♠ on a 2♣ 7♥ 9♦ flop](docs/desktop-en.jpg) | ![Mobile layout of the same hand](docs/mobile-en.jpg) |

## Running

The recommended way is to hand the job to a coding agent (Claude Code, Codex,
etc.): you fetch the code, then tell the agent to start it.

**1. Get the code**

```bash
git clone https://github.com/ahbencat/poker_calculator.git
cd poker_calculator
```

(Or download the ZIP from the repository page and unpack it.)

**2. Ask the agent to run it**

Start your agent in that folder (`claude` for Claude Code, `codex` for Codex)
and paste:

```text
This folder is a zero-dependency static Texas Hold'em equity calculator
(plain HTML/JS, no build step, nothing to install).
Run `python3 server.py 8000 127.0.0.1` from this folder in the background,
confirm http://127.0.0.1:8000/ returns the page, then open that URL in my browser.
```

**Without an agent**

```bash
python3 server.py 8000 127.0.0.1   # then open http://127.0.0.1:8000/
python3 server.py                  # 0.0.0.0:8000; phones can access it over the LAN
```

Or just double-click `index.html` (works over `file://`).

No build step, no third-party dependencies (server is Python 3.7+ stdlib).

## Configuration

`js/config.js` is a classic script loaded before `app.js`. It supplies the
initial state of the header controls, not runtime settings:

```js
var PokerConfig = {
  fixedSeedDefault: true, // initial state of the "Fixed seed" checkbox
  randomSeed: 1025,       // initial seed, integer in 0..4294967295
};
```

Reload to restore these defaults. The header has a **Fixed seed** checkbox and a
seed number field labelled **Monte Carlo random seed**; settings are not persisted
across reloads. When the checkbox
is on, every calculation runs a fixed 50,000 simulations with the chosen seed:
identical inputs then give bitwise-identical results. When it is off, the seed
is fresh each task and the usual time/SE stopping policy applies. An invalid
seed shows a visible error and blocks calculation rather than silently falling
back to randomness. Exact enumeration (all hole cards known) is unaffected.

## Testing & Verification

```bash
node test/run_tests.js         # 46 tests: hand self-checks, exact vectors V1–V6, seed validation, MC lifecycle/hybrid sampling, dead cards
python3 test/oracle.py         # Independent naive Python cross-check (fast: checksum + V1/V2 + mixed vectors M1/M2)
python3 test/oracle.py --full  # Adds preflop vectors V3–V6 (~1–3 minutes)
python3 test/server_smoke.py   # server.py smoke test: static assets 200 + dotfiles 404
node test/bench.js             # Performance benchmark (incl. joint vs hybrid equal-cost comparison)
```

Key verification values (confirmed by dual JS/Python implementations):

- Score sum of the first 5000 lexicographic 7-card combinations = `37575761920`
- Exact vectors (equity = win + tie split; suits must be pinned — AA vs KK varies
  between 81.26% and 82.64% depending on suit overlap):

| Vector | Input | Result |
|---|---|---|
| V1 river | AsAh vs KdKc, board 2c 7h 9d Js | AA **95.4545%** |
| V2 flop | same, board 2c 7h 9d | AA **91.6162%** |
| V3 preflop | AsAh vs KdKc | AA **81.2555%** |
| V4 preflop | AsAh vs KsKh (full suit overlap) | AA **82.6366%** |
| V5 preflop | AsKs vs QdQc | AKs **46.2145%** |
| V6 3-way | AsAh / KdKc / QsQh | **66.5054% / 18.8755% / 14.6191%** |

## Project Structure

```
index.html              page skeleton (classic <script> tags, file:// compatible)
css/style.css           mobile-first styles (poker-table theme, portrait card faces)
js/cards.js             card encoding (rank<<2|suit), input validation (incl. dead cards)
js/evaluator.js         7-card evaluator (branchless state machine + suit lane counting, ~19.5M evals/s)
js/engine.js            equity engine (createTask entry: mode selection, exact / Monte Carlo / preview)
js/config.js            defaults for the header fixed-seed controls
js/app.js               UI state machine, sliced scheduling (MessageChannel), signature-based recalc, bilingual strings
server.py               static hosting (stdlib; dotfiles blocked; open to LAN by default)
docs/                   algorithm docs (with flowcharts) + dependency inventory + screenshots
test/                   46 Node tests + Python cross-check (incl. mixed vectors) + server smoke + benchmark
```

## Technical Highlights

- **Evaluator**: 4 branchless "seen exactly k times" rank-mask state machines + 4-byte
  suit lane counting (zero mask building without a flush), 3 small 8192-entry tables
  (straight/popcount/top5); zero allocation per call. Uses the invariant that a flush
  cannot coexist with quads or a full house within 7 cards
- **Exact enumeration**: odometer-style combination enumeration (innermost-digit fast
  path), pausable/resumable; time check every 2048 boards
- **Monte Carlo** (automatic fallback for missing hole cards): joint pure random
  sampling (partial Fisher–Yates, seedable mulberry32, outer-sample variance
  confidence interval, budget/SE/maxIters stop priority) plus an explicit
  opt-in hybrid conditional sampler (hole sampling + exact board enumeration);
  completion latching, stop reasons, `evaluations` metadata; also used for the 100ms preview
- **Recalc suppression**: keyed on an input signature (all players' hole-card slots
  + board + fixed-seed switch and seed); unchanged inputs cost zero recomputation; the last rendered result is
  replayed when player-row DOM is rebuilt
- **Responsive UI**: computation runs in 12ms slices yielded via MessageChannel
  (avoids the setTimeout 4ms clamp); heavy preflop enumerations keep showing the preview
  value until the exact result is ready
- **file:// compatible**: deliberately avoids ES Modules, Workers and any third-party
  dependencies (blocked by same-origin policy over file://)

## Monte Carlo: search logic and page modes

### Search logic (engine `createMcTask`)

The MC task first validates its options (`minIters ≤ maxIters`, a positive or
`Infinity` budget, `seTarget ≥ 0`, `sampling ∈ {auto, joint, hybrid}`), then
samples according to the sampler. **`iterations` always counts completed outer
samples** — enumerated boards are never counted as independent samples.

**joint (the default; `auto` always picks joint)** — each outer sample is one
randomly dealt board runout:

1. **RNG** — `mulberry32`, seedable via `opts.seed` (tests pin a seed for
   determinism); the default seed mixes `Date.now()` with `Math.random()`,
   so without an explicit seed win/tie vary slightly between runs (equity on
   the uniform branch stays exact regardless).
2. **Partial Fisher–Yates shuffle** — only the first
   `need = unknown hole cards + unknown board cards` entries of the available deck
   are shuffled (known and dead cards are already excluded), which samples exactly
   the missing cards uniformly from the remaining multiset. Unknown hole slots are
   filled first, then unknown board slots.
3. **Settle the deal** — evaluate all P players' 7 cards, find the best score and
   the number `w` of winners; each winner accumulates `1/w` equity (division via
   lookup table) and bumps the `win`/`tie` counters. `eq²` is accumulated alongside
   for the sample variance.
4. **Stop priority** (checked at outer boundaries) — `maxIters` is checked every
   sample; the rest in order: `budgetMs` (counts actual compute time only, and
   takes precedence over `minIters`) → uniform-random `uniform` reaching
   `minIters` → max SE across players below `seTarget` (at deterministic
   checkpoints, every 64 joint outer samples).
5. **Result** — per-player `equity / win / tie / se` plus additive metadata
   (`sampling / seed / stopReason / boardsPerSample / boardsEvaluated /
   evaluations / activeMs`); a completed task is strictly idempotent.

**hybrid (explicit opt-in, `sampling: "hybrid"`)** — an outer sample draws only
the unknown hole cards, then **exactly enumerates** all `B = C(L−H, K)` board
combinations from the remaining deck with those holes held fixed, committing the
conditional mean `X = sum(share)/B` (`eq²` accumulates X², not the mean of
per-board share² — correlated boards must not be treated as independent samples).
Slicing may yield mid-enumeration and resume, but an outer sample is committed
only after all B boards are enumerated. Per-outer-sample variance is lower,
which suits callers that cap the outer-sample count or need conditional
estimates; **the equal-cost benchmark shows joint usually achieves lower
variance** (conditional enumeration divides the outer-sample count by B, and
board-conditional variance rarely compensates), so `auto` never selects hybrid —
see the joint-vs-hybrid comparison in `node test/bench.js`.

Two special cases:

- **Fully random table** (no hole cards specified): players are exchangeable, so
  equity is *exactly* `1/P` — a mathematical fact, not an estimate — reported as
  `uniform: true` with `se = 0`; win/tie are averaged across players to reduce
  noise. The task stops right after `minIters` and stays lightweight joint.
- **100ms preview** — a heavy exact
  enumeration (≥ 500K evaluations, e.g. preflop) first runs the same routine with
  `budgetMs: 100, minIters: 5000, maxIters: 60000` (SE target disabled — capped by
  iteration count and time only), pinned to joint sampling with the caller's seed
  forwarded, then hands over to exact enumeration. The preview stays visible
  (`provisional` flag → "Quick preview") until the exact value replaces it.

### How the page selects a mode

The mode decision in `Engine.createTask` / `classify` is unchanged:

```
mode = unknownHoles === 0 && exactEvals <= 6,000,000 ? "exact" : "mc"
```

`app.js` waits until **any hole card is selected** (an empty or board-only table
does not compute), then passes **all** players to `createTask`:

- All hole-card slots complete → `unknownHoles === 0`, so exact enumeration is
  selected, including the 100ms preview → exact swap for heavy preflop inputs.
  The heaviest all-complete page input is 4 players preflop (`C(44,5) × 4 =
  4,344,032` evaluations), below the 6,000,000 fuse.
- Any hole-card slot missing (including a completely empty player) → MC samples
  the unknown holes and board cards; all players get results. Selected cards stay
  fixed and are excluded from the sample deck by `prepare()`.
- The fully random `uniform` branch stays an engine API: the UI always has at
  least one known hole card before it starts, so no empty-table 50/50 page mode
  is exposed.

MC results are estimates (with ±SE), unlike exact enumeration; the 46-test suite
covers MC determinism, uniform `1/P`, lifecycle/stopping contracts, and hybrid
unbiasedness. The seed used by the page is controlled by the header controls, whose defaults come from `js/config.js`.

**What the preview estimate is conditioned on**: even the provisional numbers are
grounded in the actual table state — the picked hole cards and the community cards
on the table are *fixed* inputs. Each preview iteration keeps them and only samples
the remaining undealt cards from the deck (on the page that means the not-yet-dealt
board slots, since all hole cards are known). So the preview answers exactly the
same conditional question the exact enumeration later settles — "given these hole
cards and this board, who wins?" — only by sampling a subset of runouts instead of
enumerating all of them. It is a fast estimate of the same quantity, not a
different one.

## License

Released under the [MIT License](LICENSE).

---

**Keywords**: Texas Hold'em · NLHE · poker odds calculator · poker equity calculator ·
win rate / win probability · hand ranking · 德州扑克 · 德克萨斯扑克 · 胜率计算器 ·
胜率 概率 计算 · Monte Carlo simulation · exact enumeration · vanilla JavaScript ·
no-build static site · offline web app
