import type { Num } from "@lookthrough/schema";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "../src/app/App.tsx";
import { Figure } from "../src/components/Figure.tsx";
import { NodeIcon } from "../src/components/TokenIcon.tsx";
import { FixtureSnapshotClient, FixtureStressClient } from "../src/data/fixture.ts";
import { buildIndex, SnapshotIndexContext } from "../src/lib/snapshot-index.ts";
import { orderNotModelled } from "../src/routes/StressLab.tsx";

const snapshot = await new FixtureSnapshotClient().latest();
const index = buildIndex(snapshot);

function withIndex(ui: React.ReactNode) {
  return render(<SnapshotIndexContext.Provider value={index}>{ui}</SnapshotIndexContext.Provider>);
}

const estimateFact = Object.values(snapshot.facts).find(
  (f) => f.confidence === "estimate" && typeof f.value === "number",
);

describe("Figure", () => {
  it("formats an exact fact and opens its provenance", async () => {
    withIndex(<Figure num={snapshot.totals.valueUsd} format="usd" testId="fig" />);
    const btn = screen.getByTestId("fig");
    expect(btn).toHaveTextContent("$100,000");
    expect(btn).toHaveAttribute("data-confidence", "exact");
    await userEvent.click(btn);
    expect(await screen.findByTestId("provenance-popover")).toHaveTextContent("kind: fixture");
    expect(screen.getByTestId("confidence-badge")).toHaveTextContent("exact");
  });

  it("marks estimates with a distinct style and no glyph prefix (spec §5.4)", () => {
    const num: Num = { v: estimateFact?.value as number, f: estimateFact?.id ?? "" };
    withIndex(<Figure num={num} format="usdCompact" testId="fig" />);
    const btn = screen.getByTestId("fig");
    expect(btn.textContent?.startsWith("≈")).toBe(false);
    expect(btn.textContent?.startsWith("$")).toBe(true);
    expect(btn).toHaveAttribute("data-confidence", "estimate");
  });

  it("renders null as an em dash with a reason", async () => {
    withIndex(<Figure num={{ v: null, f: "totals.valueUsd" }} format="usd" testId="fig" nullReason="No data here." />);
    const btn = screen.getByTestId("fig");
    expect(btn).toHaveTextContent("—");
    await userEvent.click(btn);
    expect(await screen.findByTestId("provenance-popover")).toHaveTextContent("No data here.");
  });
});

describe("App", () => {
  it("shows the banner and the total from fixtures", async () => {
    render(
      <App clients={{ source: "fixture", snapshot: new FixtureSnapshotClient(), stress: new FixtureStressClient() }} />,
    );
    expect(await screen.findByTestId("synthetic-banner")).toBeInTheDocument();
    expect(await screen.findByTestId("total-value")).toHaveTextContent("$100,000");
  });

  it("shows an error screen, not a blank page, on invalid data", async () => {
    const bad = new FixtureSnapshotClient({ snapshot: { schemaVersion: "2.0" }, presets: [], stress: {} });
    render(<App clients={{ source: "fixture", snapshot: bad, stress: new FixtureStressClient() }} />);
    await waitFor(() => expect(screen.getByTestId("error-screen")).toBeInTheDocument());
    expect(screen.getByTestId("error-screen")).toHaveTextContent("Snapshot failed validation");
    expect(screen.getByTestId("error-screen")).toHaveTextContent("schemaVersion");
  });
});

describe("NodeIcon", () => {
  it("never shows a branded icon for an unregistered asset, even one labelled USDC", () => {
    const usdc = snapshot.graph.nodes.find((n) => n.type === "asset" && n.symbol === "USDC");
    if (!usdc) throw new Error("demo USDC missing");
    const branded = render(<NodeIcon node={usdc} />);
    expect(branded.container.querySelector("img")).not.toBeNull();
    branded.unmount();
    const fake = { ...usdc, label: "USDC? (unregistered 0x5555…5555)", flags: ["unknown-backing" as const] };
    const { container } = render(<NodeIcon node={fake} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector('[data-icon="unknown"]')).not.toBeNull();
  });
});

describe("Not modelled ordering", () => {
  it("puts market- and position-specific items first and the generic wallet note last", () => {
    const items = [
      { nodeId: "wallet:demo", reason: "Exit order is not modelled" },
      { nodeId: "market:1:aave-v3-usdc-wsteth", reason: "Shared Aave pool" },
      { nodeId: "position:aave-usdc", reason: "position caveat" },
    ];
    const ordered = orderNotModelled(items, index, new Map()).map((i) => i.nodeId);
    expect(ordered).toEqual(["position:aave-usdc", "market:1:aave-v3-usdc-wsteth", "wallet:demo"]);
  });
});
