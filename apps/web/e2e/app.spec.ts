import { expect, type Page, test } from "@playwright/test";

const SOURCE = process.env.LT_E2E_SOURCE ?? "local";
const exactSource = SOURCE !== "fixture";

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  return errors;
}

const MINUS = "−";

test("1. Overview shows $100,000, the demo banner and the attention list", async ({ page }) => {
  await page.goto("/#/");
  await expect(page.getByTestId("total-value")).toHaveText("$100,000");
  await expect(page.getByTestId("synthetic-banner")).toContainText("Demo — a fictional $100,000 portfolio");
  await expect(page.getByTestId("coverage-line")).toBeVisible();
  await expect(page.getByTestId("positions-table")).toBeVisible();
  await expect(page.getByTestId("scenario-yusd-collapse")).toBeVisible();
});

test("2. Clicking yUSD-demo on the map focuses it and opens its detail", async ({ page }) => {
  await page.goto("/#/exposure");
  await page
    .getByRole("button", { name: /^yUSD-demo, / })
    .first()
    .click();
  await expect(page.getByTestId("focus-chip")).toBeVisible();
  const panel = page.getByTestId("node-panel");
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("heading", { name: /yUSD-demo/ })).toBeVisible();
  await expect(page).toHaveURL(/focus=/);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("focus-chip")).toHaveCount(0);
});

test("3. Overlap axes say so, the protocol partition shows N_eff", async ({ page }) => {
  await page.goto("/#/exposure?by=issuer");
  await expect(page.getByTestId("overlap-note")).toBeVisible();
  await expect(page.getByTestId("n-eff")).toHaveCount(0);
  await page.goto("/#/exposure?by=protocol");
  await expect(page.getByTestId("n-eff")).toContainText("3.1");
});

test("4. yusd-collapse: an honest range headline, what is left out and the assumptions", async ({ page }) => {
  await page.goto("/#/stress");
  await page.getByTestId("preset-yusd-collapse").click();
  await expect(page.getByTestId("stress-counter")).toHaveText(`${MINUS}$5,536`, { timeout: 10_000 });
  await expect(page.getByTestId("stress-range")).toContainText("$8,000");
  await expect(page.getByTestId("range-bar")).toBeVisible();
  await expect(page.getByTestId("not-modelled")).toContainText("Demo wallet");
  await expect(page.getByTestId("assumptions")).toContainText("liquidation efficiency 90%");
  await expect(page.getByTestId("loss-path")).toBeVisible();
  await expect(page.getByTestId("loss-by-position")).toContainText("Hightide USDC");
});

test("5. Clicking the total opens the provenance popover with kind: fixture", async ({ page }) => {
  await page.goto("/#/");
  await page.getByTestId("total-value").click();
  const pop = page.getByTestId("provenance-popover");
  await expect(pop).toBeVisible();
  await expect(pop.getByTestId("source-kind")).toHaveText("kind: fixture");
  await page.keyboard.press("Escape");
  await expect(pop).toHaveCount(0);
});

test("6. Dark theme: every screen renders without console errors or foreign requests", async ({
  page,
  baseURL,
}, testInfo) => {
  const errors = collectErrors(page);
  const foreign: string[] = [];
  const allowed = [baseURL ?? "", SOURCE === "http" ? "http://127.0.0.1:8788/" : null].filter((x): x is string => !!x);
  page.on("request", (r) => {
    const url = r.url();
    if (!url.startsWith("data:") && !allowed.some((a) => url.startsWith(a))) foreign.push(url);
  });
  await page.addInitScript(() => localStorage.setItem("lt-theme", "dark"));
  await page.goto("/#/exposure");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByTestId("exposure-map").locator("[data-node]").first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("map-dark.png"), fullPage: true });
  for (const route of ["/", "/stress", "/positions", "/positions/hightide-usdc", "/wallets", "/help"]) {
    await page.goto(`/#${route}`);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  }
  expect(errors).toEqual([]);
  expect(foreign).toEqual([]);
});

test("7. A slider moves the counter to the exact engine result", async ({ page }) => {
  test.skip(!exactSource, "the fixture source only returns preset results (approximate)");
  await page.goto("/#/stress?scenario=yusd-collapse");
  const counter = page.getByTestId("stress-counter");
  await expect(counter).toHaveText(`${MINUS}$5,536`, { timeout: 10_000 });
  const slider = page.getByTestId("slider-dropPct");
  await slider.focus();
  for (let i = 0; i < 3; i++) await slider.press("Shift+ArrowLeft");
  await expect(slider).toHaveAttribute("aria-valuetext", `${MINUS}50%`);
  // V' = 52·0.5 = 26; bad debt 19 of S 50 → 0.38; vault 32·0.38/80 = 0.152 of $20,000
  await expect(counter).toHaveText(`${MINUS}$3,040`, { timeout: 10_000 });
  await expect(page.getByTestId("approximate-badge")).toHaveCount(0);
  await expect(page).toHaveURL(/k=/);
});

test("8. Deep links reload from a plain file server; old paths forward", async ({ page }) => {
  await page.goto("/#/position/aave-usdc");
  await expect(page.getByRole("heading", { level: 1, name: "Aave v3 USDC" })).toBeVisible();
  await expect(page).toHaveURL(/#\/positions\/aave-usdc$/);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Aave v3 USDC" })).toBeVisible();
  await expect(page).toHaveTitle(/Position/);
  await page.goto("/#/stress?preset=usdc-depeg-10");
  await page.reload();
  await expect(page.getByTestId("preset-usdc-depeg-10")).toHaveAttribute("aria-pressed", "true");
  await page.goto("/stress?preset=eth-crash-40");
  await expect(page).toHaveURL(/#\/stress\?/);
  await expect(page.getByTestId("preset-eth-crash-40")).toHaveAttribute("aria-pressed", "true");
  const res = await page.request.get("/positions/");
  expect(res.status()).toBe(200);
});

test("9. Honest headline forms: a range with its basis, an exact point, exposure that is not modelled", async ({
  page,
}) => {
  await page.goto("/#/stress?scenario=eth-crash-40");
  await expect(page.getByTestId("stress-counter")).toHaveText(`${MINUS}$3,624`, { timeout: 10_000 });
  await expect(page.getByTestId("stress-range")).toHaveText(/^between \$3,360 and \$[0-9,]+$/);
  await expect(page.getByTestId("stress-headline")).toContainText("low: liquidators recover 100%");
  await page.getByTestId("preset-usdc-depeg-10").click();
  await expect(page.getByTestId("stress-counter")).toHaveText(`${MINUS}$7,800`, { timeout: 10_000 });
  await expect(page.getByTestId("stress-range")).toHaveCount(0);
  await expect(page.getByTestId("stress-headline")).toContainText("Exact for this scenario");
});

test("10. Stress fits 1024 px, names its sliders apart and keeps knobs across a reload", async ({ page }) => {
  test.skip(!exactSource, "the fixture source only returns preset results");
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto("/#/stress?scenario=usdc-depeg-10");
  const counter = page.getByTestId("stress-counter");
  await expect(counter).toHaveText(`${MINUS}$7,800`, { timeout: 10_000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const sliders = page.getByTestId("slider-recovery");
  const names = await sliders.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  expect(new Set(names).size).toBe(names.length);
  for (const s of await sliders.all()) {
    await s.focus();
    await s.press("End");
  }
  // both USDC legs at $0.99: 1% of the $78,000 deposited in USDC
  await expect(counter).toHaveText(`${MINUS}$780`, { timeout: 10_000 });
  await page.reload();
  await expect(counter).toHaveText(`${MINUS}$780`, { timeout: 10_000 });
});

test("11. A scenario switch never shows the previous scenario's figure under the new title", async ({ page }) => {
  await page.goto("/#/stress?scenario=yusd-collapse");
  await expect(page.getByTestId("stress-counter")).toHaveText(`${MINUS}$5,536`, { timeout: 10_000 });
  await page.evaluate(() => {
    const seen: [string, string][] = [];
    (window as unknown as { __seen: typeof seen }).__seen = seen;
    const tick = () => {
      const h = document.querySelector('[data-testid="stress-headline"] h2')?.textContent ?? "";
      const c = document.querySelector('[data-testid="stress-counter"]')?.textContent ?? "";
      seen.push([h, c]);
      if (seen.length < 600) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.getByTestId("preset-hightide-exploit").click();
  await expect(page.getByTestId("stress-counter")).toHaveText(`${MINUS}$20,000`, { timeout: 10_000 });
  const seen = await page.evaluate(() => (window as unknown as { __seen: [string, string][] }).__seen);
  const newTitle = seen.at(-1)?.[0] ?? "";
  expect(seen.filter(([h, c]) => h === newTitle && c.includes("5,536"))).toEqual([]);
});

test("12. Keyboard on the map, titles and one h1 per route", async ({ page }) => {
  await page.goto("/#/exposure");
  const node = page.getByRole("button", { name: /^yUSD-demo, / }).first();
  await node.focus();
  await page.keyboard.press("Tab");
  const next = await page.evaluate(() => document.activeElement?.getAttribute("data-node"));
  expect(next).toBeTruthy();
  await node.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("node-panel")).toBeVisible();
  await expect(page).toHaveTitle("Exposure · Lookthrough");
  await page.goto("/#/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page).toHaveTitle("Overview · Lookthrough");
  await expect(page.getByTestId("theme-toggle")).toHaveCount(1);
});

test("13. Onboarding: the demo explains itself, a live server asks for an address and validates it", async ({
  page,
}) => {
  await page.goto("/#/wallets/add");
  if (SOURCE === "http") {
    await expect(page.getByTestId("add-wallet-form")).toBeVisible();
    const input = page.getByTestId("wallet-address");
    await input.fill("vitalik.eth");
    await input.blur();
    await expect(page.getByTestId("wallet-address-error")).toContainText(/ENS/);
    await expect(page.getByTestId("find-positions")).toBeDisabled();
    await input.fill("0x1234");
    await input.blur();
    await expect(page.getByTestId("wallet-address-error")).toContainText("not an EVM address");
    await input.fill(`0x${"ab".repeat(20)}`);
    await expect(page.getByTestId("wallet-address-error")).toHaveCount(0);
    await expect(page.getByTestId("find-positions")).toBeEnabled();
  } else {
    await expect(page.getByTestId("demo-explainer")).toBeVisible();
    await expect(page.getByTestId("demo-explainer")).toContainText("This is the demo");
  }
  await page.getByTestId("synthetic-banner").getByRole("link").click();
  await expect(page).toHaveURL(/#\/wallets/);
});

test("14. Help: a ? popover explains a figure, the guide panel and the guide page search", async ({ page }) => {
  await page.goto("/#/");
  await page.getByTestId("help-total-value").first().click();
  const pop = page.getByTestId("help-popover");
  await expect(pop).toBeVisible();
  await expect(pop).toContainText(/Total value/i);
  await page.keyboard.press("Escape");
  await expect(pop).toHaveCount(0);
  await page.getByTestId("help-button").click();
  await expect(page.getByTestId("help-panel")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto("/#/help");
  await page.getByTestId("help-page-search").fill("LLTV");
  await expect(page.getByTestId("help-topic").first()).toBeVisible();
});

test("15. The data status chip opens data health with coverage", async ({ page }) => {
  await page.goto("/#/");
  await page.getByTestId("data-status").click();
  await expect(page.getByTestId("data-health")).toBeVisible();
  await expect(page.getByTestId("coverage-detail")).toBeVisible();
});

test("16. De-cluttered map: bounded rows per column and no overlapping labels", async ({ page }) => {
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/#/exposure");
    await expect(page.getByTestId("exposure-map").locator("[data-node]").first()).toBeVisible();
    const boxes = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="exposure-map"] [data-testid="map-label"]')]
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0)
        .map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height })),
    );
    expect(boxes.length).toBeGreaterThan(4);
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        if (!a || !b) continue;
        const overlap = a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;
        expect(overlap, `labels ${i} and ${j} overlap at ${width}px`).toBe(false);
      }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  }
});

/* ----------------------------------------------------------------------------------------- phase 2 */

const http = SOURCE === "http";

test("17. Stress bound headline: cbbtc-drop-20 reads $0 – $1,140 with its bound line", async ({ page }) => {
  await page.goto("/#/stress?scenario=cbbtc-drop-20");
  await expect(page.getByTestId("stress-counter")).toHaveText("$0 – $1,140", { timeout: 10_000 });
  await expect(page.getByTestId("stress-headline")).toContainText(/up to/);
});

test("18. Not-modelled headline: aave-oracle-freeze says so and names the exposed dollars", async ({ page }) => {
  await page.goto("/#/stress?scenario=aave-oracle-freeze");
  await expect(page.getByText("Not modelled").first()).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(/\$30,000\s*of your portfolio is exposed/)).toBeVisible();
});

test("19. Position Hightide: realised yield and break-even on the realised basis", async ({ page }) => {
  await page.goto("/#/positions/hightide-usdc?scenario=yusd-collapse&n=12");
  await expect(page.getByTestId("yield-answer")).toContainText("It states 11.8% but paid 7.1% over 30 days.");
  await expect(page.getByTestId("not-a-probability")).toContainText("This is not a probability.");
  await expect(page.getByTestId("worth-months")).toContainText("47 months", { timeout: 15_000 });
  await expect(page.getByTestId("worth-years")).toContainText("once every 10.6 years");
  await expect(page.getByTestId("worth-threshold")).toContainText("31%");
});

test("20. Changes: where it went sums to the total; ahead says can become up to $15,000", async ({ page }) => {
  await page.goto("/#/changes");
  const cents = async (id: string) =>
    Math.round(
      Number(((await page.getByTestId(id).textContent()) ?? "0").replace(/[^0-9.−+-]/g, "").replace("−", "-")) * 100,
    );
  await expect(page.getByTestId("went-total")).toBeVisible();
  const parts = await page.locator('[data-testid^="went-"]:not([data-testid="went-total"])').allTextContents();
  const sum = parts.reduce((a, t) => a + Math.round(Number(t.replace(/[^0-9.−-]/g, "").replace("−", "-")) * 100), 0);
  expect(sum).toBe(await cents("went-total"));
  await page.getByTestId("tab-ahead").click();
  await expect(page.getByTestId("scheduled-effect").first()).toContainText("can become up to $15,000");
});

test("21. Replay: scrubber, first flag and what it would have missed", async ({ page }) => {
  await page.goto("/#/replay/_example");
  await expect(page.getByTestId("first-flag-line")).toContainText("First flag (phase-1 rules): 28 Nov");
  await expect(page.getByTestId("replay-misses")).toContainText("Synthetic example");
  await page.getByTestId("scrubber").focus();
  await page.keyboard.press("End");
  await expect(page).toHaveURL(/t=2026-11-30/);
  await expect(page.getByTestId("depositor-value")).toHaveText("$96,680");
  await expect(page.getByTestId("replay-sources")).toContainText("CC BY 4.0");
});

test("22. Wallets: a public host set through the env variable is labelled (mocked API)", async ({ page }) => {
  test.skip(!http, "the wallets screen talks to a live server only");
  await page.route("**/api/snapshot", async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    await route.fulfill({ response: res, json: { ...body, synthetic: false } });
  });
  await page.route("**/api/wallets", (route) =>
    route.fulfill({
      json: {
        items: [{ id: "w1", label: "Main", address: `0x${"ab".repeat(20)}`, positions: 1, valueUsd: 1000 }],
        rpc: [
          {
            chainId: 1,
            source: "env",
            host: "ethereum-rpc.publicnode.com",
            envVar: "LOOKTHROUGH_RPC_1",
            publicHost: true,
            archive: null,
          },
        ],
      },
    }),
  );
  await page.goto("/#/wallets");
  await expect(page.getByTestId("rpc-public-host").first()).toContainText("public endpoint (set by you)");
  await expect(page.getByTestId("rpc-setup")).toContainText('export LOOKTHROUGH_RPC_1="https://…"');
});
