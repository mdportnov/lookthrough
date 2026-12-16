import { expect, type Page, type Route, test } from "@playwright/test";

/**
 * Wallet onboarding against a mocked C-26 API: POST answers 202 {jobId}, the job is polled stage by stage, 409 for a
 * duplicate, `discovery_failed` inside the job, DELETE back to an empty install. The live client only exists when the
 * build talks HTTP, so the mocked flow runs under LT_E2E_SOURCE=http; static builds check the self-hosting explainer.
 */
const SOURCE = process.env.LT_E2E_SOURCE ?? "local";
const live = SOURCE === "http";

const NEW = "0x1111111111111111111111111111111111111111";
const DUP_UNSEEN = "0x2222222222222222222222222222222222222222";
const EMPTY = "0x3333333333333333333333333333333333333333";

const STAGES = [
  ["aave-v3:1", "Aave v3 · Ethereum"],
  ["aave-v3:8453", "Aave v3 · Base"],
  ["morpho", "Morpho vaults"],
  ["erc4626", "ERC-4626 vaults"],
  ["erc20", "Token balances"],
  ["snapshot", "Building snapshot"],
] as const;

const FOUND = [
  { id: "aave-weth", protocol: "aave-v3", chainId: 1, label: "Aave v3 WETH", valueUsd: 12_000 },
  { id: "steak-usdc", protocol: "morpho-vault-v1", chainId: 1, label: "Steakhouse USDC", valueUsd: 30_000 },
];

const RPC = [
  { chainId: 1, source: "public", host: "ethereum-rpc.example", envVar: "LOOKTHROUGH_RPC_1" },
  { chainId: 8453, source: "env", host: "base.example", envVar: "LOOKTHROUGH_RPC_8453" },
];

type Wallet = { id: string; label: string; address: string; positions: number; valueUsd: number | null };

function mockApi(page: Page) {
  const wallets: Wallet[] = [];
  const jobs = new Map<string, { address: string; label: string; polls: number; fail: boolean }>();
  const calls: string[] = [];
  const json = (route: Route, status: number, body: unknown) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

  const jobBody = (j: { address: string; label: string; polls: number; fail: boolean }) => {
    const step = Math.min(j.polls, STAGES.length);
    const stages = STAGES.map(([id, label], i) => ({
      id,
      label,
      status: i < step ? "done" : i === step ? "running" : "waiting",
      found: i < step ? (id === "aave-v3:1" || id === "morpho" ? (j.fail ? 0 : 1) : 0) : null,
      error: null,
    }));
    const discovered = j.fail ? [] : FOUND.filter((_, i) => (i === 0 ? step > 0 : step > 2));
    if (j.fail && step >= 5)
      return {
        status: "failed",
        stages,
        discovered: [],
        result: null,
        error: { code: "discovery_failed", message: "No positions were found on either chain." },
      };
    if (step < STAGES.length) return { status: "running", stages, discovered, result: null, error: null };
    const wallet: Wallet = { id: "w1", label: j.label, address: j.address, positions: 2, valueUsd: 42_000 };
    if (!wallets.some((w) => w.id === wallet.id)) wallets.push(wallet);
    return {
      status: "done",
      stages,
      discovered,
      result: { wallet, discovered, snapshotId: "s1", ignoredDust: 3 },
      error: null,
    };
  };

  return page
    .route("**/api/**", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      calls.push(`${req.method()} ${path}`);
      if (path === "/api/health")
        return json(route, 200, {
          ok: true,
          version: "0.0.0",
          mode: "live",
          lastSnapshotAt: null,
          wallets: wallets.length,
        });
      if (path === "/api/snapshot")
        return json(route, 404, { error: { code: "no_snapshot", message: "No snapshot yet." } });
      if (path === "/api/wallets" && req.method() === "GET") return json(route, 200, { items: wallets, rpc: RPC });
      if (path === "/api/wallets" && req.method() === "POST") {
        const body = req.postDataJSON() as { address: string; label?: string };
        if (body.address === DUP_UNSEEN)
          return json(route, 409, { error: { code: "duplicate_wallet", message: "Already added." } });
        const id = `job-${jobs.size + 1}`;
        jobs.set(id, {
          address: body.address,
          label: body.label ?? "Wallet 1",
          polls: 0,
          fail: body.address === EMPTY,
        });
        return json(route, 202, { jobId: id });
      }
      const job = path.match(/^\/api\/wallets\/jobs\/(.+)$/);
      if (job) {
        const j = jobs.get(decodeURIComponent(job[1] ?? ""));
        if (!j) return json(route, 404, { error: { code: "not_found", message: "No such job." } });
        j.polls += 1;
        return json(route, 200, jobBody(j));
      }
      const del = path.match(/^\/api\/wallets\/(.+)$/);
      if (del && req.method() === "DELETE") {
        const i = wallets.findIndex((w) => w.id === decodeURIComponent(del[1] ?? ""));
        if (i >= 0) wallets.splice(i, 1);
        return json(route, 200, { snapshotId: wallets.length ? "s2" : null });
      }
      return json(route, 404, { error: { code: "not_found", message: path } });
    })
    .then(() => ({ calls, wallets }));
}

function consoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  return errors;
}

test.describe("wallet onboarding", () => {
  test("static builds explain self-hosting instead of a form", async ({ page }) => {
    test.skip(live, "the http build talks to a server");
    await page.goto("/#/wallets/add");
    const box = page.getByTestId("demo-explainer");
    await expect(box).toBeVisible();
    await expect(box).toContainText("pnpm dev");
    await expect(box).toContainText("LOOKTHROUGH_RPC_1");
  });

  test("first run: progress, result, duplicate, remove", async ({ page }) => {
    test.skip(!live, "needs the HTTP data source");
    const errors = consoleErrors(page);
    const api = await mockApi(page);
    await page.goto("/#/");
    await expect(page).toHaveURL(/#\/wallets\/add$/);
    await expect(page.getByTestId("data-status")).toContainText("No wallet yet");
    await expect(page.getByTestId("refresh")).toHaveCount(0);

    const who = page.getByTestId("who-sees");
    await expect(who).toContainText("ethereum-rpc.example");
    await expect(who).toContainText("LOOKTHROUGH_RPC_1");
    await expect(who).not.toContainText("LOOKTHROUGH_RPC_8453");
    await expect(page.getByTestId("find-positions")).toHaveText("Find positions using public RPC");

    await page.getByTestId("wallet-address").fill(NEW);
    await page.locator("#wallet-label").fill("Test wallet");
    await page.getByTestId("find-positions").click();

    const discovery = page.getByTestId("discovery");
    await expect(discovery).toBeVisible();
    await expect(discovery.locator('[data-stage="aave-v3:1"][data-status="done"]')).toBeVisible();
    await expect(discovery).toContainText("Found so far");
    await expect(discovery).toContainText("Aave v3 WETH");

    const result = page.getByTestId("discovery-result");
    await expect(result).toBeVisible({ timeout: 15_000 });
    await expect(result).toContainText("Found 2 positions worth $42,000");
    await expect(page.getByTestId("ignored-dust")).toContainText("3 balances under $1 were ignored");

    await result.getByRole("button", { name: "Add another wallet" }).click();
    await page.getByTestId("wallet-address").fill(NEW);
    await page.getByTestId("find-positions").click();
    await expect(page.getByTestId("wallet-address-error")).toContainText('already added as "Test wallet"');

    await page.goto("/#/wallets");
    await expect(page.getByTestId("wallets-table")).toContainText("Test wallet");
    await page.getByRole("button", { name: "Remove Test wallet" }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(page).toHaveURL(/#\/wallets\/add$/);
    expect(api.wallets).toHaveLength(0);
    expect(api.calls.filter((c) => c === "POST /api/wallets")).toHaveLength(1);
    expect(api.calls.some((c) => c.startsWith("DELETE /api/wallets/w1"))).toBe(true);
    expect(errors).toEqual([]);
  });

  test("409 from the server shows under the field", async ({ page }) => {
    test.skip(!live, "needs the HTTP data source");
    await mockApi(page);
    await page.goto("/#/wallets/add");
    await page.getByTestId("wallet-address").fill(DUP_UNSEEN);
    await page.getByTestId("find-positions").click();
    await expect(page.getByTestId("wallet-address-error")).toContainText("already added");
    await expect(page.getByTestId("add-wallet-form")).toBeVisible();
  });

  test("discovery_failed inside the job replaces the progress with a retry", async ({ page }) => {
    test.skip(!live, "needs the HTTP data source");
    await mockApi(page);
    await page.goto("/#/wallets/add");
    await page.getByTestId("wallet-address").fill(EMPTY);
    await page.getByTestId("find-positions").click();
    const err = page.getByTestId("discovery-error");
    await expect(err).toBeVisible({ timeout: 15_000 });
    await expect(err).toHaveAttribute("data-code", "discovery_failed");
    await expect(err).toContainText("No positions were found on either chain.");
    await expect(err.getByRole("button", { name: "Retry" })).toBeVisible();
    await err.getByRole("button", { name: "Try another address" }).click();
    await expect(page.getByTestId("add-wallet-form")).toBeVisible();
  });
});
