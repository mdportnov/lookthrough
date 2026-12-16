# Lookthrough — design direction

Status: proposal, 2026-12-10. Supersedes the "no crypto neon/gradients/glass, no coloured chips" line in PRD §8 ("Visual language"). Everything else in PRD §8 and §11.3 (screens, acceptance, AA contrast, light+dark, no CDN fonts or analytics, `prefers-reduced-motion`) still holds.

The brief: Lookthrough should read as a 2026 Web3 product, not a generic admin dashboard, and should not slip back into 2021 neon. Concretely, it should sit next to Morpho, Euler, Hyperliquid and Aave Pro and look like it belongs there.

---

## 1. What actually ships in late 2026

Method: the production HTML and CSS of the reference apps were downloaded on 2026-12-10 and their font stacks and colour tokens extracted. That is more reliable than agency trend posts, which are mostly marketing. DefiLlama, Arkham, Kamino and Ethena returned bot-protection pages, so those four are described from their public pages and press coverage, not from their CSS.

### 1.1 Observed tokens

| Product | Type | Dark canvas / surfaces | Accent | Notes |
|---|---|---|---|---|
| [Morpho app](https://app.morpho.org) | Inter Variable (UI) + **FK Grotesk** (titles), system mono | `#090909` / card `#101011` / popover `#282829` | blue `#2973ff` | Light theme `#f5f5f5` with card `#fafcff`. Muted text is white at alpha (`#ffffff78`) and destructive is a tinted pink (`#ff7792`). Since Oct 2026 the app shows the oracle configuration per market. |
| [Euler](https://app.euler.finance) | Inter + **Besley serif** + ui-monospace | neutral ramp | teal `#1c997c` / `#2ae5b9` | Has dedicated `--chart-*` tokens (line, fill at 15% alpha, grid, axis, tooltip), i.e. data-viz is tokenised separately from the UI. |
| [Hyperliquid](https://app.hyperliquid.xyz) | Inter-based custom face, mono for numbers | `#0f1a1f`, inset `#273035`, divider white 6% | mint `#97fce4`, text on accent `#04060c` | Error `#ed7088`. Dense terminal panels separated by 1px hairlines, tabular figures, slashed zero on addresses ([third-party spec](https://www.webdesignhot.com/design.md/hyperliquid/)). |
| [Uniswap](https://app.uniswap.org) | **Basel Grotesk** Book/Medium + Inter | surface1 `#131313`, surface2 `#1f1f1f`, surface3 white 12% | brand pink (sparingly) | Neutrals are a single ink colour at three alphas (`neutral1/2/3`). Colour is mostly carried by token icons. |
| [Aave](https://aave.com) / [Aave Pro (V4)](https://aave.com/blog/aave-v4-live-ethereum) | Custom **Aave Repro** + **Repro Mono** + Inter | — | Aave purple/teal | Since V4 (Mar 2026) the product is split in two: a "fintech-test" consumer app and Aave Pro for power users, which exposes Hubs and Spokes, risk-premium curves and config IDs. |
| [Fluid](https://fluid.io) | **Satoshi** + mono | light-first `#fff` / ink `#01040e` | blue `#366fff`, supply magenta `#f14af4` | Borders and cards are ink at 4–8% alpha. Chart tokens are named. |
| [Zerion](https://zerion.io) | **Aeonik Pro** + mono | deep indigo `#06003c` hero | cyan `#3ffdee` → blue `#2461ed` | The gradient is confined to the hero. The product UI is neutral. |
| [Jupiter](https://jup.ag) | Inter + mono | green-black ramp `#121a1c`–`#2e3c2c` | lime `#acf47d` → cyan `#00bef0` | Gradients appear only on primary CTAs and highlights. |
| [Phantom](https://phantom.com) | Custom **Phantom** family (9 cuts) | — | violet | Strong brand type, playful but disciplined. |
| [Sky](https://sky.money) | Webflow brand system | `#080331` / `#110c2d` | blue `#4331e9`, plus salmon/green/yellow brand colours | The most "brand-colourful" of the set. Even here, system colours are flat tints. |
| [Pendle](https://app.pendle.finance) | Inter (from Google Fonts, which Lookthrough must not do) | — | — | — |
| [DefiLlama pool Risk pages](https://defillama.com/yields/pool/d3b75c5c-3e30-4c87-ad3c-f94b9359c59f/risk) | system-ui | — | — | Each pool gets a collateral look-through, an oracle-exposure figure, an "if it breaks" default (−30%), an all-to-zero bad-debt ceiling and a track record. This is a direct functional competitor (PRD §0). |

### 1.2 Trends that hold across the set

1. **The dark canvas is near-black and slightly tinted, never pure navy.** Observed values sit in the `#04060c`–`#131313` range, with a cool tint (Hyperliquid, Jupiter) or neutral (Morpho, Uniswap). Surfaces step up in lightness by about 3–6%. Shadows do almost no work in dark mode, and depth comes from surface steps plus hairlines.
2. **One saturated accent on a neutral system.** Morpho uses blue, Hyperliquid mint, Euler teal and Fluid blue. Text on the accent is near-black when the accent is light. Secondary colours are alpha tints of the ink colour, not new hues.
3. **Type is a grotesk for display plus Inter or similar for UI plus mono for figures.** FK Grotesk, Basel, Aeonik, Satoshi and custom faces (Aave Repro, Phantom) sit on top of Inter. Euler is the outlier with a serif (Besley) for editorial moments. Every reference uses tabular figures for numbers, and the more serious ones add a slashed or dotted zero for hashes.
4. **Density is back for the pro tier.** Aave split off Aave Pro, Morpho launched Morpho Prime and a Curator App, and Hyperliquid's terminal layout is the de-facto standard for power users. A 1px hairline grid replaces boxed cards. The consumer tier is airy, but Lookthrough's user is a pro lender.
5. **Data-viz has its own tokens.** Euler and Fluid ship `--chart-1…n`, grid, axis and tooltip tokens. Fills are 10–25% alpha of the line colour.
6. **Gradients and glow are confined to a few places.** They appear on marketing heroes (Zerion, Sky), on one CTA (Jupiter), or on data that carries state. In-app chrome is flat everywhere. [The Protocol's "State of Crypto Design" (Mar 2026)](https://designprotocol.substack.com/p/state-of-crypto-design) explicitly lists aggressive neon gradients and decorative type as scam signals and ties two- or three-colour palettes to trust. [crypto.news](https://crypto.news/crypto-design-trends-from-rebellion-to-simplicity-opinion/) describes the same move "from rebellion to simplicity".
7. **Risk transparency is now a product surface.** Morpho shows oracle configuration, Aave Pro shows risk-premium curves and DefiLlama has per-pool Risk pages. The visual language for "what's underneath" is still mostly tables. Nobody has made it spatial yet, which is the opening for Lookthrough.
8. **Grain, haze and soft gradients** are the general 2026 graphic trend ([Creative Bloq](https://www.creativebloq.com/design/graphic-design/texture-warmth-and-tactile-rebellion-the-big-graphic-design-trends-for-2026)). In crypto products they show up only on marketing surfaces, not in the app.
9. **Token and chain icons carry the colour.** In Uniswap, Zerion and Jupiter, the neutral UI lets round token logos be the only multi-colour element. Address chips use a mono face, a short `0x1234…abcd` form and a copy affordance.
10. **Loading uses skeleton shimmer at low contrast.** Empty states are a single line of text plus one action, without illustrations in the pro apps.

---

## 2. Candidate directions

### A. "Terminal" (Hyperliquid / Morpho Prime lineage)
Near-black with a cool tint, one mint or blue accent, Inter plus mono, everything boxed in hairline panels at maximum density.
- Pros: instantly reads as a "real crypto pro tool", and it is cheap to build.
- Cons: it is indistinguishable from twenty perp terminals. The Exposure Map would become one more panel, and the "wow" (PRD §14) would get lost.

### B. "Institutional editorial" (Euler / Aave Pro / research-report lineage)
Warm neutral paper in the light theme and graphite in the dark theme, with serif headlines, a grotesk for the UI, and a blue accent.
- Pros: trustworthy and close to the old PRD language.
- Cons: it reads as a research PDF or fintech product rather than Web3, and the owner explicitly asked to move away from that.

### C. "Lens" (recommended)
A dark, cool ink canvas where **the graph is the light source**. Chrome is flat, dense and neutral, in the Terminal register. The Exposure Map and Stress Lab sit on a slightly deeper, lit "light table", where sankey ribbons are luminous translucent bands. A single iris-blue accent means "structure and interaction", and a single coral-red means "loss". Glow exists, but only on data that carries state: the hovered path and the stress loss front. It never appears on buttons, cards or text. Typography is Geist with Geist Mono for figures and provenance, plus Instrument Serif italic for a few editorial ledes, which gives the Euler-style seriousness without becoming a research PDF.
- Why: it matches what ships (neutral system, one accent, grotesk + mono, flat chrome, tokenised data-viz). The product's unique asset, seeing *through* the vault, becomes the visual signature, and gradients and glow get a job (encoding value and loss) instead of decorating. The name "Lookthrough" maps literally to a lens or light table.

**Recommendation: C, "Lens".** The rest of this document specifies it.

---

## 3. Colour system

### 3.1 Principles
- **Two hues carry meaning.** Iris (`accent`) means interactive or structural. Coral-red (`loss`) means money lost, danger or opacity. Amber is reserved for warnings, such as source warnings and the `approximate` flag. Green appears only for "fully withdrawable now / healthy", and only in small amounts.
- **Ink + alpha.** Secondary text, borders and fills are steps of one ink colour, the way Uniswap and Morpho do it. The solid hex values below are the composited equivalents, so contrast can be verified.
- **Categorical colours never use red.** Red always means loss.

### 3.2 Dark theme (default)

| Token | Hex | Use |
|---|---|---|
| `--lt-canvas` | `#07090D` | page background, map light table |
| `--lt-surface-1` | `#0D1117` | panels, sidebars |
| `--lt-surface-2` | `#141A23` | raised rows, inputs, hover |
| `--lt-surface-3` | `#1B2230` | popovers, menus |
| `--lt-line` | `#232B38` | hairlines (decorative, 1px) |
| `--lt-line-strong` | `#334052` | input borders, focused separators |
| `--lt-text` | `#EEF2F7` | primary text, figures |
| `--lt-text-2` | `#A9B3C1` | secondary text, labels |
| `--lt-text-3` | `#8692A3` | tertiary text, axis ticks, captions |
| `--lt-accent` | `#9AA6FF` | iris: links, focus, selection, active path |
| `--lt-on-accent` | `#07090D` | text on an accent fill |
| `--lt-loss` | `#FF5A4E` | loss, danger, opaque nodes |
| `--lt-warn` | `#F2B84B` | warnings, `approximate` |
| `--lt-ok` | `#4FD1A5` | withdrawable-now, healthy |
| `--lt-info` | `#6CB6FF` | neutral notices |

Contrast, as computed (WCAG 2.x relative luminance), against canvas / surface-1 / surface-2 / surface-3:

| Text token | canvas | s-1 | s-2 | s-3 | Verdict |
|---|---|---|---|---|---|
| text `#EEF2F7` | 17.7 | 16.8 | 15.5 | 14.2 | AAA |
| text-2 `#A9B3C1` | 9.4 | 8.9 | 8.2 | 7.5 | AAA |
| text-3 `#8692A3` | 6.3 | 6.0 | 5.5 | 5.1 | AA (body) |
| accent `#9AA6FF` | 8.8 | 8.4 | 7.7 | 7.0 | AAA |
| loss `#FF5A4E` | 6.5 | 6.1 | 5.7 | 5.2 | AA (body) |
| warn `#F2B84B` | 11.1 | 10.6 | 9.8 | 8.9 | AAA |
| ok `#4FD1A5` | 10.4 | 9.9 | 9.2 | 8.3 | AAA |
| on-accent `#07090D` on accent | 8.8 | | | | AAA |

Hairlines (`line`, `line-strong`) are decorative and exempt from contrast rules. Every element whose boundary carries meaning, such as inputs, slider tracks and checkboxes, uses `line-strong` **plus** a fill, or `text-3` for the track (≥ 3:1).

### 3.3 Light theme

| Token | Hex |
|---|---|
| `--lt-canvas` | `#F5F6F8` |
| `--lt-surface-1` | `#FFFFFF` |
| `--lt-surface-2` | `#EEF0F4` |
| `--lt-surface-3` | `#FFFFFF` (+ elevation shadow) |
| `--lt-line` | `#DDE1E7` |
| `--lt-line-strong` | `#C3C9D2` |
| `--lt-text` | `#0B0F17` |
| `--lt-text-2` | `#454E5C` |
| `--lt-text-3` | `#5D6776` |
| `--lt-accent` | `#3B4BD8` |
| `--lt-on-accent` | `#FFFFFF` |
| `--lt-loss` | `#C8202F` |
| `--lt-warn` | `#8F5B00` |
| `--lt-ok` | `#08704F` |
| `--lt-info` | `#1F63C7` |

Contrast against canvas / white / surface-2: text 17.7 / 19.2 / 16.8; text-2 7.8 / 8.4 / 7.4; text-3 5.3 / 5.7 / 5.0; accent 6.1 / 6.6 / 5.8; loss 5.2 / 5.7 / 5.0; warn 5.3 / 5.7 / 5.0; ok 5.6 / 6.1 / 5.4; white on accent 6.6; white on loss 5.7. All pass AA for body text.

### 3.4 Severity scale (flags, signals, source warnings)

| Level | Name | Dark | Light | Shape cue (never colour alone) |
|---|---|---|---|---|
| 0 | none / info | `#8692A3` | `#5D6776` | hollow dot |
| 1 | note | `#6CB6FF` | `#1F63C7` | dot |
| 2 | watch | `#F2B84B` | `#8F5B00` | triangle |
| 3 | high | `#FF8A4C` | `#B4470E` | filled triangle |
| 4 | critical | `#FF5A4E` (= loss) | `#C8202F` (= loss) | octagon / hatched |

All levels are ≥ 5.4:1 on surface-1 in both themes. Badges are a 12%-alpha tint of the level colour as background, the level colour as text, and the shape glyph in front. These are the only "coloured chips" allowed, and only for flags such as `loop`, `fixed-oracle` and `opaque`.

### 3.5 Data-viz palettes

**Categorical (8, for axis rows and sankey node families; no red).** Order matters: assign by rank of value so the largest category always gets cat-1.

| | Dark | Light |
|---|---|---|
| cat-1 iris | `#9AA6FF` | `#4655D9` |
| cat-2 teal | `#4CC9C0` | `#0F8A82` |
| cat-3 sky | `#62B6F0` | `#1F6FB5` |
| cat-4 sage | `#A9D46F` | `#5A8A1E` |
| cat-5 violet | `#C29BF5` | `#7E4FC9` |
| cat-6 sand | `#D9B880` | `#8F6B25` |
| cat-7 orchid | `#E39AC0` | `#B23E7E` |
| cat-8 slate | `#93A4B8` | `#5A6B80` |

Every value is ≥ 7:1 on dark surfaces and ≥ 3.4:1 on light surfaces, so all pass the 3:1 non-text contrast rule as marks. Labels are always drawn in `text`/`text-2`, never in the category colour. Beyond 8 categories, the tail collapses into "Other" in cat-8.

**Sequential loss ramp (heat, 7 steps).** Used for node fill by `lossShare` and for the loss-wave ribbon. Higher loss is brighter in dark mode and darker in light mode.

| step | Dark | Light |
|---|---|---|
| 0 | `#2A1C22` | `#FDECE8` |
| 1 | `#4A2027` | `#F9CFC6` |
| 2 | `#7A2730` | `#F2A193` |
| 3 | `#B8323A` | `#E46A5A` |
| 4 | `#F0503F` | `#C8202F` |
| 5 | `#FF8A6E` | `#8E1420` |
| 6 | `#FFC2B0` | `#5A0B14` |

Build it as a `d3-scale` `scaleQuantize` over `[0, 1]` lossShare, not as an interpolated gradient, so legends stay readable.

**Sequential neutral/exposure ramp.** Iris at alpha 0.10 / 0.18 / 0.28 / 0.40 / 0.56 over the surface, used for exposure heat in tables (e.g. a share-of-portfolio cell background).

**Confidence encoding (PRD W2), applied to every `Figure`:**
- `exact`: plain.
- `estimate`: `≈` prefix plus a 1px dotted underline in `text-3`.
- `bound`: `≤` or `≥` prefix plus a dashed underline.
- `null`: `—` in `text-3`, with the reason in the popover.
In charts, an `estimate` link gets a 45° 4px hatch at 30% alpha over its fill, and a `bound` link gets a dashed 1px outline.

---

## 4. Typography

All families are OFL-1.1 and are installed from npm and bundled by Vite. Nothing is fetched at runtime.

| Role | Family | Package | Why |
|---|---|---|---|
| UI + display | **Geist** (variable 100–900) | `@fontsource-variable/geist` | A neutral grotesk in the FK Grotesk / Basel register, sharper than Inter at display sizes. Tight, modern and recognisably 2026 without being a brand-owned face. |
| Figures, addresses, provenance | **Geist Mono** (variable) | `@fontsource-variable/geist-mono` | Pairs with Geist. Used for every number in tables, the stress counter and hashes. |
| Editorial accent (sparing) | **Instrument Serif** italic 400 | `@fontsource/instrument-serif` | Ledes and empty-state lines only ("What your $100,000 actually depends on."). This is the Euler/Besley move, and it lifts the product above a terminal. |

Fallback if Geist's tabular figures or zero form disappoint in testing: `@fontsource-variable/inter` with `font-feature-settings: "tnum","cv11","zero"` and `@fontsource-variable/jetbrains-mono`. Both are OFL and on npm.

```css
/* main.tsx */
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@fontsource/instrument-serif/400-italic.css";
```

**Scale** (px; line-height; tracking; weight):

| Token | Size | LH | Tracking | Weight | Use |
|---|---|---|---|---|---|
| `display` | 56 | 1.0 | −0.035em | 600 | the Overview total, the stress counter |
| `h1` | 32 | 1.1 | −0.025em | 600 | screen titles |
| `h2` | 22 | 1.2 | −0.015em | 600 | panel titles |
| `h3` | 16 | 1.3 | −0.005em | 600 | section heads |
| `body` | 14 | 1.5 | 0 | 400 | default UI text |
| `body-sm` | 13 | 1.45 | 0 | 400 | tables, panel body |
| `label` | 12 | 1.3 | +0.02em | 500 | column headers, field labels |
| `micro` | 11 | 1.3 | +0.04em, uppercase | 500 | eyebrow labels, axis titles |
| `mono` | 13 | 1.4 | 0 | 450 | table figures |
| `mono-lg` | 20 | 1.2 | −0.01em | 500 | key figures in panels |
| `lede` | 22 | 1.3 | 0 | 400 italic serif | editorial lines |

Rules:
- Every number uses `font-variant-numeric: tabular-nums slashed-zero` (`.tnum` utility). Numbers in body prose may stay in Geist. Table and counter numbers use Geist Mono.
- Currency format: `$100,000` (full) in the Overview and Position headline, and `$5.54k` / `$1.2M` (compact, `Intl.NumberFormat` `notation:"compact"`, 3 significant digits) in dense tables and node labels. Percentages use one decimal (`12.4%`) and two decimals below 1% (`0.42%`). Negative values use the real minus sign `−` (U+2212). Ranges use an en dash with thin spaces: `$5,536  ($3,910 – $8,000)`. The e2e expectations (`$5,536`, `$8,000`, `$100,000`) match this format.
- Addresses: Geist Mono, `0x1a2b…9f0e` (4+4), with the full value in the popover and a copy button.
- Figures never use the display weight above 600, and are never shown in all caps.

---

## 5. Space, radius, elevation, texture

- **Grid:** 4px base. Scale `0 2 4 6 8 12 16 20 24 32 40 56 80`.
- **Density:** table rows are 36px (comfortable) or 28px (dense toggle). Panel padding is 16px and page gutter 24px at ≥1280px, 16px below. App shell: 56px top bar, and a 240px left rail that collapses to a 56px icon rail below 1280px.
- **Panels:** no card grid. Panels are separated by 1px `line` hairlines in a tiled, Hyperliquid-like layout. Only floating things (popovers, node panel, dialogs) get a radius and elevation.
- **Radius:** `xs 2` (bars, badges inside tables), `sm 4` (inputs, buttons), `md 8` (popovers, node panel), `lg 12` (dialogs), `full` (address chips, token icons, flag badges).
- **Elevation:** dark mode uses surface step + `line-strong` border + `0 12px 32px -8px rgb(0 0 0 / 0.6)`. Light mode uses white + `line` border + `0 1px 2px rgb(11 15 23 / 0.06), 0 8px 24px -6px rgb(11 15 23 / 0.12)`. No backdrop blur and no glass.
- **Texture:** the only non-flat surface is the **light table** behind the Map and Stress canvas: `canvas` plus a very low-contrast radial vignette (`radial-gradient(120% 80% at 50% 40%, rgb(154 166 255 / 0.05), transparent 70%)` in dark, none in light), plus an optional 2% SVG noise data-URI (inline, not a network request). It must not change the text contrast measured against `canvas`.

---

## 6. Motion

Library: `motion` (React). Every animation is gated on `useReducedMotion()`. With reduced motion, the end state renders immediately, counters jump, and there are no pulses.

| Token | Duration | Easing | Use |
|---|---|---|---|
| `instant` | 80ms | linear | hover colour, focus ring |
| `fast` | 140ms | `cubic-bezier(0.2, 0, 0, 1)` | popover in, tooltip, chip state |
| `base` | 220ms | `cubic-bezier(0.2, 0, 0, 1)` | panel slide, axis switch cross-fade |
| `slow` | 420ms | `cubic-bezier(0.16, 1, 0.3, 1)` | sankey relayout (node y, link path morph) |
| `wave-step` | 260ms per trace step | `cubic-bezier(0.4, 0, 0.2, 1)` | loss wave (below) |
| `counter` | spring `{ stiffness: 120, damping: 22 }`, ≤ 900ms | spring | stress counter |
| exit | 0.7 × enter | ease-in `cubic-bezier(0.4, 0, 1, 1)` | everything that leaves |

**What animates:**
- **Axis switch on the Exposure Map:** nodes tween to new `y0/y1`, and links morph via an interpolated `sankeyLinkHorizontal` path (`slow`). Labels cross-fade, and the 100% / `N_eff` summary fades out or in.
- **Hover path:** non-path links drop to 15% opacity (`instant`). Path links go to 85% opacity plus a 1px `accent` edge highlight and a soft outer glow (`drop-shadow(0 0 6px rgb(154 166 255 / 0.45))`, dark only). This is the first sanctioned glow.
- **Loss wave (Stress Lab signature), driven by `trace.step`:**
  1. Step *k* starts at `k × wave-step`. For every link touched at step *k*, draw an **overlay path** on top of the base link, with stroke width = `link.width × lossShare_target` (the portion of dollars that is lost), stroke `loss-ramp[4]` (dark) / `loss` (light).
  2. Animate the overlay with `pathLength` 0 → 1 over `wave-step` (motion's `pathLength`), so the red front travels left-to-right along the ribbon. The leading 24px carry a linear-gradient "front" (`loss-ramp[6]` → `loss-ramp[4]`) and a `drop-shadow(0 0 10px rgb(255 90 78 / 0.55))` in dark mode. This is the second and last sanctioned glow, and it only lives on the moving front.
  3. When the front reaches a node, the node fill tweens from `surface-2` to `loss-ramp[q(lossShare)]` over 180ms, and a 1px loss ring pulses once (scale 1 → 1.06 → 1, 300ms).
  4. The counter starts at step 0 and settles when the last step lands. Its range bracket (`low – high`) grows outward from `v` over the same timeline.
  5. When the sliders change, the wave does not replay from zero. Overlays tween width and colour to the new result (`base`), so dragging a slider feels like live physics rather than a restart. **Replay** is an explicit button, and the "Not modelled" block never animates.
- **Counter:** the digits roll with a spring on the numeric value (`useSpring` → formatted string), in Geist Mono `display`, so the width never jitters. The colour shifts from `text` to `loss` once the loss exceeds 0.5% of the portfolio.
- **Skeletons:** a `surface-2` block with a 1.2s linear shimmer at 6% white. With reduced motion it is static.
- **Nothing else moves.** That means no parallax, no idle floating, no animated backgrounds and no number count-up on Overview load (the values render final).

---

## 7. Screens

App shell: a left rail with the wordmark (Geist 600, a small iris lens glyph), nav (Overview, Exposure Map, Stress Lab, Positions), and at the bottom snapshot block/time plus the theme toggle. The top bar holds a breadcrumb, a snapshot chip (`Block 21,904,112 · 4m ago`, in mono) and source-health dots. The **Synthetic demo data** banner is a full-width 32px strip in `warn` at 12% alpha with `warn` text and a triangle glyph. It is always visible and cannot be dismissed.

### 7.1 Overview — "the total and what it stands on"
- Top row: the total in `display` (`$100,000`, Geist Mono). Next to it, three secondary figures in `mono-lg`: *Withdrawable now* (with an `ok` dot when ≥ 90%), *Weighted stated APY*, *Status*. Below it, a lede in Instrument Serif italic: *"What your $100,000 actually depends on."*
- **Signature moment:** a 120px-tall **mini lens strip**, a horizontal stacked bar per intersecting axis (`collateral`, `issuer`, `oracle`, `curator`) showing the top-3 dependencies with their cat colours. Opaque segments are hatched in loss. Clicking a strip deep-links to the Map with that axis selected.
- Then a two-column hairline grid: *Top dependencies* (table) and *Signals and source warnings* (severity list).

### 7.2 Exposure Map — "the light table"
- Full-bleed canvas on the light table. Columns run left to right: wallet → positions → venues → markets → collateral → backing → (oracle/curator as dependency dots attached under each market, not extra columns).
- **Links** are translucent ribbons in the source node's category colour at 35% opacity. In dark mode use `mix-blend-mode: screen`, so overlapping exposures visibly brighten where dollars stack. In light mode use `multiply` at 28%. This additive layering is the "look-through" signature.
- **Nodes** are 8px-wide bars (radius 2) in `text-2`, with labels in Geist 12/500 plus a mono figure. Flagged nodes carry severity glyphs. **Opaque** nodes are filled with a 45° 3px loss-coloured hatch on 12% loss tint and labelled "Unknown backing", in line with principle 7 ("unknown is visible").
- **Back-edges** are drawn as dashed arcs above the sankey in `text-3`, and turn `accent` on hover.
- **Axis switcher:** a segmented control with 8 items, grouped by a divider into *Partitioning* and *Overlapping*. Under it, a summary line shows `HHI` / `N_eff` for partitioning axes, and "Rows overlap — sums exceed 100%" for overlapping ones.
- **Node panel** (right, 400px, slides over with `base`): header with token icon, name and flag badges; figures via `Figure`; paths list; links to `url` and `llamaRiskUrl` with an external-link glyph.
- Keyboard: nodes are focusable in column order. Focus gets a 2px `accent` ring with a 2px offset in the `canvas` colour, plus the hover-path treatment.
- At 390px, the canvas is replaced by a table of the same axis (W7).

### 7.3 Stress Lab — "pull a thread"
- Same light-table map at 65% width. The right column (35%) holds the **counter block** at the top: `display` loss figure, range line in `mono`, "of $100,000 (5.5%)" in `text-2`, and an `approximate` badge in `warn` when the result is approximate.
- Preset chips sit above the sliders. They are text buttons with a hairline border and an iris fill when selected.
- Sliders use a 4px `text-3` track, an `accent` fill up to the thumb, and a 16px thumb with a 2px canvas-coloured ring. The current value shows in a mono tooltip above the thumb while dragging. `oracleFollows` is a two-state segmented toggle labelled *Oracle follows price / Oracle fixed*.
- **Assumptions** and **Not modelled** are always visible, stacked under the counter. *Not modelled* has a 2px left rule in `warn`, so the model's limits get an honest visual weight.
- Signature moment: the loss wave (§6).

### 7.4 Position — "how fast can I leave"
- Header: token or vault icon, name, curator address chip, share price in mono.
- **Exit ladder** (signature): four columns `now / 24h / 7d / 30d`. Each is a vertical bar filled to the withdrawable fraction in `ok` → `warn` → `loss` according to fraction thresholds (≥ 90% / 50–90% / < 50%), with the mechanism named under it ("Idle + liquidity adapter", "maxWithdraw"). Across the ladder runs a horizontal marker for **your position**, which makes `positionToFree` visible: if your bar is taller than the free liquidity, the overshoot is hatched in loss.
- Composition table: a market or collateral share column as an inline 64px bar in cat colours, and figures in mono.
- Pending changes, when present, are listed as a timeline with `warn` dots.
- Sources: a list of `Fact`s (kind, block, contract) in mono.

### 7.5 Provenance popover (cross-cutting, W2)
- It is triggered by click or Enter on any `Figure`. A figure shows a dotted underline on hover/focus to signal that it can be opened.
- Content (320px, `surface-3`, radius 8): eyebrow `micro` "SOURCE", value in `mono-lg`, confidence badge (`exact` / `estimate` / `bound`), then rows in `body-sm`: Kind · Chain + block (mono) · Contract (address chip) · Selector (mono) · URL + JSON path · Timestamp (relative + ISO on hover). A footer button reads "View on explorer ↗".
- Entry animation is `fast` (opacity + 4px y). It is focus-trapped and closes on Esc.

---

## 8. Tokens and chain icons

- **Source:** `@web3icons/core` (MIT, SVG, tree-shakeable; also `@web3icons/react`) for tokens, networks and wallets. `cryptocurrency-icons` (CC0) is the fallback. Icons are imported at build time and never hotlinked from CoinGecko, TrustWallet or similar CDNs.
- **Registry-backed:** a registry entry may carry `icon: "<web3icons id>"`. If it is missing, render a **monogram chip**: a circle filled with a categorical colour chosen deterministically from a hash of the address, with the first 2 letters of the symbol in Geist 600 and `on-accent`-style contrast. This keeps visual rhythm without inventing brand assets.
- **Protocol and curator logos** are trademarks. Use them only where the icon pack includes them under its licence. Otherwise use the monogram. Never redraw a logo.
- **Chain badge:** a 10px chain icon overlapping the token icon at bottom-right with a 1.5px `surface-1` ring (the Uniswap/Zerion pattern).
- **Sizes:** 16 (tables), 20 (node labels), 28 (headers). Icons are always round. Leave them unfiltered (they carry the colour) and dim them to 60% opacity when their node is not on the hovered path.

---

## 9. Tailwind 4 implementation

`apps/web/src/styles/theme.css` (imported once from `main.css` after `@import "tailwindcss";`):

```css
@import "tailwindcss";

@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *));

:root,
[data-theme="dark"] {
  color-scheme: dark;
  --lt-canvas: #07090d;
  --lt-surface-1: #0d1117;
  --lt-surface-2: #141a23;
  --lt-surface-3: #1b2230;
  --lt-line: #232b38;
  --lt-line-strong: #334052;
  --lt-text: #eef2f7;
  --lt-text-2: #a9b3c1;
  --lt-text-3: #8692a3;
  --lt-accent: #9aa6ff;
  --lt-on-accent: #07090d;
  --lt-loss: #ff5a4e;
  --lt-warn: #f2b84b;
  --lt-ok: #4fd1a5;
  --lt-info: #6cb6ff;
  --lt-sev-0: #8692a3;
  --lt-sev-1: #6cb6ff;
  --lt-sev-2: #f2b84b;
  --lt-sev-3: #ff8a4c;
  --lt-sev-4: #ff5a4e;
  --lt-cat-1: #9aa6ff;
  --lt-cat-2: #4cc9c0;
  --lt-cat-3: #62b6f0;
  --lt-cat-4: #a9d46f;
  --lt-cat-5: #c29bf5;
  --lt-cat-6: #d9b880;
  --lt-cat-7: #e39ac0;
  --lt-cat-8: #93a4b8;
  --lt-loss-0: #2a1c22;
  --lt-loss-1: #4a2027;
  --lt-loss-2: #7a2730;
  --lt-loss-3: #b8323a;
  --lt-loss-4: #f0503f;
  --lt-loss-5: #ff8a6e;
  --lt-loss-6: #ffc2b0;
  --lt-link-opacity: 0.35;
  --lt-link-blend: screen;
  --lt-glow-accent: drop-shadow(0 0 6px rgb(154 166 255 / 0.45));
  --lt-glow-loss: drop-shadow(0 0 10px rgb(255 90 78 / 0.55));
  --lt-lens: radial-gradient(120% 80% at 50% 40%, rgb(154 166 255 / 0.05), transparent 70%);
  --lt-shadow-pop: 0 12px 32px -8px rgb(0 0 0 / 0.6);
}

[data-theme="light"] {
  color-scheme: light;
  --lt-canvas: #f5f6f8;
  --lt-surface-1: #ffffff;
  --lt-surface-2: #eef0f4;
  --lt-surface-3: #ffffff;
  --lt-line: #dde1e7;
  --lt-line-strong: #c3c9d2;
  --lt-text: #0b0f17;
  --lt-text-2: #454e5c;
  --lt-text-3: #5d6776;
  --lt-accent: #3b4bd8;
  --lt-on-accent: #ffffff;
  --lt-loss: #c8202f;
  --lt-warn: #8f5b00;
  --lt-ok: #08704f;
  --lt-info: #1f63c7;
  --lt-sev-0: #5d6776;
  --lt-sev-1: #1f63c7;
  --lt-sev-2: #8f5b00;
  --lt-sev-3: #b4470e;
  --lt-sev-4: #c8202f;
  --lt-cat-1: #4655d9;
  --lt-cat-2: #0f8a82;
  --lt-cat-3: #1f6fb5;
  --lt-cat-4: #5a8a1e;
  --lt-cat-5: #7e4fc9;
  --lt-cat-6: #8f6b25;
  --lt-cat-7: #b23e7e;
  --lt-cat-8: #5a6b80;
  --lt-loss-0: #fdece8;
  --lt-loss-1: #f9cfc6;
  --lt-loss-2: #f2a193;
  --lt-loss-3: #e46a5a;
  --lt-loss-4: #c8202f;
  --lt-loss-5: #8e1420;
  --lt-loss-6: #5a0b14;
  --lt-link-opacity: 0.28;
  --lt-link-blend: multiply;
  --lt-glow-accent: none;
  --lt-glow-loss: none;
  --lt-lens: none;
  --lt-shadow-pop: 0 1px 2px rgb(11 15 23 / 0.06), 0 8px 24px -6px rgb(11 15 23 / 0.12);
}

@theme inline {
  --color-canvas: var(--lt-canvas);
  --color-surface-1: var(--lt-surface-1);
  --color-surface-2: var(--lt-surface-2);
  --color-surface-3: var(--lt-surface-3);
  --color-line: var(--lt-line);
  --color-line-strong: var(--lt-line-strong);
  --color-ink: var(--lt-text);
  --color-ink-2: var(--lt-text-2);
  --color-ink-3: var(--lt-text-3);
  --color-accent: var(--lt-accent);
  --color-on-accent: var(--lt-on-accent);
  --color-loss: var(--lt-loss);
  --color-warn: var(--lt-warn);
  --color-ok: var(--lt-ok);
  --color-info: var(--lt-info);
  --color-sev-0: var(--lt-sev-0);
  --color-sev-1: var(--lt-sev-1);
  --color-sev-2: var(--lt-sev-2);
  --color-sev-3: var(--lt-sev-3);
  --color-sev-4: var(--lt-sev-4);
  --color-cat-1: var(--lt-cat-1);
  --color-cat-2: var(--lt-cat-2);
  --color-cat-3: var(--lt-cat-3);
  --color-cat-4: var(--lt-cat-4);
  --color-cat-5: var(--lt-cat-5);
  --color-cat-6: var(--lt-cat-6);
  --color-cat-7: var(--lt-cat-7);
  --color-cat-8: var(--lt-cat-8);
  --color-loss-0: var(--lt-loss-0);
  --color-loss-1: var(--lt-loss-1);
  --color-loss-2: var(--lt-loss-2);
  --color-loss-3: var(--lt-loss-3);
  --color-loss-4: var(--lt-loss-4);
  --color-loss-5: var(--lt-loss-5);
  --color-loss-6: var(--lt-loss-6);
  --shadow-pop: var(--lt-shadow-pop);
}

@theme {
  --font-sans: "Geist Variable", ui-sans-serif, system-ui, sans-serif;
  --font-mono: "Geist Mono Variable", ui-monospace, SFMono-Regular, Menlo, monospace;
  --font-serif: "Instrument Serif", ui-serif, Georgia, serif;

  --text-display: 3.5rem;
  --text-display--line-height: 1;
  --text-display--letter-spacing: -0.035em;
  --text-h1: 2rem;
  --text-h1--line-height: 1.1;
  --text-h1--letter-spacing: -0.025em;
  --text-h2: 1.375rem;
  --text-h2--line-height: 1.2;
  --text-h2--letter-spacing: -0.015em;
  --text-h3: 1rem;
  --text-h3--line-height: 1.3;
  --text-body: 0.875rem;
  --text-body--line-height: 1.5;
  --text-body-sm: 0.8125rem;
  --text-body-sm--line-height: 1.45;
  --text-label: 0.75rem;
  --text-label--line-height: 1.3;
  --text-label--letter-spacing: 0.02em;
  --text-micro: 0.6875rem;
  --text-micro--line-height: 1.3;
  --text-micro--letter-spacing: 0.04em;
  --text-mono-lg: 1.25rem;
  --text-mono-lg--line-height: 1.2;
  --text-lede: 1.375rem;
  --text-lede--line-height: 1.3;

  --radius-xs: 2px;
  --radius-sm: 4px;
  --radius-md: 8px;
  --radius-lg: 12px;

  --ease-out-lt: cubic-bezier(0.2, 0, 0, 1);
  --ease-emph: cubic-bezier(0.16, 1, 0.3, 1);
  --ease-wave: cubic-bezier(0.4, 0, 0.2, 1);
  --ease-in-lt: cubic-bezier(0.4, 0, 1, 1);

  --animate-shimmer: lt-shimmer 1.2s linear infinite;
  @keyframes lt-shimmer {
    from { background-position: -200% 0; }
    to { background-position: 200% 0; }
  }
}

@utility tnum {
  font-variant-numeric: tabular-nums slashed-zero;
}
@utility light-table {
  background-color: var(--lt-canvas);
  background-image: var(--lt-lens);
}
@utility glow-accent {
  filter: var(--lt-glow-accent);
}
@utility glow-loss {
  filter: var(--lt-glow-loss);
}
@utility hatch-loss {
  background-image: repeating-linear-gradient(45deg, color-mix(in oklab, var(--lt-loss) 55%, transparent) 0 1.5px, transparent 1.5px 4px);
  background-color: color-mix(in oklab, var(--lt-loss) 12%, transparent);
}

@layer base {
  html { background: var(--lt-canvas); color: var(--lt-text); font-family: var(--font-sans); -webkit-font-smoothing: antialiased; }
  :focus-visible { outline: 2px solid var(--lt-accent); outline-offset: 2px; }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; }
  }
}
```

Notes:
- Theme selection: `data-theme` on `<html>`, initialised from `localStorage` or else `prefers-color-scheme`, defaulting to dark. A tiny inline script in `index.html` sets it before first paint to avoid a flash. That script is local, not a CDN.
- SVG marks read colours via `fill="var(--lt-cat-3)"`, so theme switches need no re-render. For d3 scales, keep `const CAT = Array.from({length: 8}, (_, i) => \`var(--lt-cat-${i + 1})\`)`.
- SVG hatches for opaque sankey nodes go in a `<pattern id="hatch-loss">` in the map's `<defs>`, with stroke `var(--lt-loss)`.
- Sankey link blend: `style={{ mixBlendMode: "var(--lt-link-blend)" as any, opacity: "var(--lt-link-opacity)" }}`. In practice, set these via a class (`[mix-blend-mode:var(--lt-link-blend)]`).
- Check `Geist Mono` and `slashed-zero`: if the zero form is not slashed or dotted, swap the mono to JetBrains Mono (it has the `zero` feature) and keep `slashed-zero` in the utility.
- AA guard: add a Vitest that parses this file's hex values and asserts the pairs from §3.2/§3.3 are ≥ 4.5, so the palette can't silently regress.

---

## 10. Empty, loading and error states

- **Loading:** skeleton rows match the final layout (same heights). The map skeleton is 5 grey columns of bars, without fake links. No spinners, except a 12px one inside buttons.
- **Empty (no positions):** one serif lede, *"Nothing to look through yet."*, with a mono hint showing the CLI command (`lookthrough collect <address>`) and a copy button. No illustration.
- **Error (zod failure, W1):** `surface-1` panel with a 2px `loss` left rule, a title in `h3`, the validation message in mono and a "Copy details" action. Never a blank page.
- **`approximate` result:** a `warn` badge next to the counter, plus a one-line explanation in `text-2`.

---

## 11. Anti-patterns

1. Neon on black: saturated magenta/cyan text, outer glows on buttons or cards, glowing borders. Glow lives only on the hovered path and the loss front (§6).
2. Purple-to-teal "Solana" gradients, mesh blobs and aurora backgrounds in the app. The only gradient is the lens vignette at ≤ 5% alpha and the 24px wave front.
3. Glassmorphism and backdrop blur on panels or popovers.
4. 3D coins, isometric illustrations, WebGL backgrounds. PRD §11.3 also forbids graph WebGL libs. The sankey stays SVG.
5. Red or green as category colours, or "green = good APY". Green means only "withdrawable/healthy", and red means only loss.
6. A card grid with drop shadows (2020 SaaS admin). Use hairline tiles instead.
7. Numbers in proportional figures, numbers that change width while animating, or count-up animations on page load.
8. Colour as the only signal. Severity always has a glyph, opaque nodes have a hatch, and confidence has a prefix plus an underline.
9. Hotlinked token logos, Google Fonts, icon CDNs or analytics. Everything is bundled.
10. Advice-like UI ("Move funds", green CTA to another vault). PRD principle 6 holds: the UI shows, it does not recommend.
11. Decorative crypto lexicon in copy ("degen", "wagmi", rocket emoji). The copy is plain English and precise.
12. Truncated addresses without a way to see or copy the full value.

---

## 12. Sources

- Morpho app CSS tokens and fonts: https://app.morpho.org (fetched 2026-12-10). Oracle-configuration display: https://pluang.com/en/news-feed/morpho-app-rincian-oracle-pasar-untuk-pengguna. Morpho Prime / Curator App: https://morpho.org/blog/introducing-morpho-prime
- Euler app CSS (Inter + Besley, chart tokens): https://app.euler.finance
- Hyperliquid app CSS: https://app.hyperliquid.xyz. Third-party design spec: https://www.webdesignhot.com/design.md/hyperliquid/
- Uniswap app CSS (Basel Grotesk, neutral/surface alpha system): https://app.uniswap.org
- Aave site fonts (Aave Repro / Repro Mono / Inter): https://aave.com. V4 + Aave Pro: https://aave.com/blog/aave-v4-live-ethereum, https://www.theblock.co/post/395617/aave-v4-launches-ethereum-mainnet
- Fluid (Satoshi, chart tokens): https://fluid.io
- Zerion (Aeonik Pro, hero-only gradient): https://zerion.io
- Jupiter (Inter, CTA gradients): https://jup.ag
- Phantom (custom type family): https://phantom.com
- Sky (brand system): https://sky.money
- Pendle (Inter): https://app.pendle.finance
- DefiLlama pool Risk page (functional competitor): https://defillama.com/yields/pool/d3b75c5c-3e30-4c87-ad3c-f94b9359c59f/risk
- "State of Crypto Design", The Protocol, Mar 2026: https://designprotocol.substack.com/p/state-of-crypto-design
- "Crypto design trends: from rebellion to simplicity": https://crypto.news/crypto-design-trends-from-rebellion-to-simplicity-opinion/
- 2026 graphic trends (grain, haze, texture): https://www.creativebloq.com/design/graphic-design/texture-warmth-and-tactile-rebellion-the-big-graphic-design-trends-for-2026
- "DeFi dashboards should show consequence, not just data": https://dev.to/somaryuu/defi-dashboards-should-show-consequence-not-just-data-1ko9
- Fonts (all OFL-1.1, npm): `@fontsource-variable/geist`, `@fontsource-variable/geist-mono`, `@fontsource/instrument-serif`, fallback `@fontsource-variable/inter`, `@fontsource-variable/jetbrains-mono`
- Icons: `@web3icons/core` (MIT, https://github.com/0xa3k5/web3icons), `cryptocurrency-icons` (CC0, https://github.com/atomiclabs/cryptocurrency-icons)
