import type { GraphNode } from "@lookthrough/schema";
import base from "@web3icons/core/svgs/networks/background/base.svg.js";
import ethereum from "@web3icons/core/svgs/networks/branded/ethereum.svg.js";
import wbtc from "@web3icons/core/svgs/tokens/background/WBTC.svg.js";
import aave from "@web3icons/core/svgs/tokens/branded/AAVE.svg.js";
import cbbtc from "@web3icons/core/svgs/tokens/branded/CBBTC.svg.js";
import dai from "@web3icons/core/svgs/tokens/branded/DAI.svg.js";
import eth from "@web3icons/core/svgs/tokens/branded/ETH.svg.js";
import ldo from "@web3icons/core/svgs/tokens/branded/LDO.svg.js";
import usdc from "@web3icons/core/svgs/tokens/branded/USDC.svg.js";
import usdt from "@web3icons/core/svgs/tokens/branded/USDT.svg.js";

const uri = (svg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

const TOKENS: Record<string, string> = {
  USDC: uri(usdc),
  USDT: uri(usdt),
  CBBTC: uri(cbbtc),
  WBTC: uri(wbtc),
  ETH: uri(eth),
  WETH: uri(eth),
  DAI: uri(dai),
};
const CHAINS: Record<number, string> = { 1: uri(ethereum), 8453: uri(base) };
const ENTITIES: Record<string, string> = {
  "protocol:aave-v3": uri(aave),
  "issuer:lido": uri(ldo),
  "chain:1": CHAINS[1] as string,
  "chain:8453": CHAINS[8453] as string,
};

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function monogramColor(seed: string): string {
  return `var(--lt-cat-${(hash(seed) % 8) + 1})`;
}

function initials(text: string): string {
  const clean = text.replace(/[^A-Za-z0-9]/g, "");
  return clean.slice(0, 2).toUpperCase() || "?";
}

type Props = {
  symbol?: string | null;
  label: string;
  seed: string;
  chainId?: number | null;
  size?: 16 | 20 | 28 | 36;
  dim?: boolean;
  entityId?: string;
};

/** Round token / entity icon with an optional chain badge. Bundled SVGs only, monogram fallback. */
export function TokenIcon({ symbol, label, chainId, size = 20, dim, entityId }: Props) {
  const src = (symbol && TOKENS[symbol.toUpperCase()]) || (entityId && ENTITIES[entityId]) || null;
  const badge = chainId ? CHAINS[chainId] : undefined;
  const badgeSize = Math.max(8, Math.round(size * 0.48));
  return (
    <span
      className="relative inline-block shrink-0"
      style={{ width: size, height: size, opacity: dim ? 0.6 : 1 }}
      aria-hidden="true"
    >
      {src ? (
        <img src={src} alt="" width={size} height={size} className="block rounded-full" draggable={false} />
      ) : (
        <span
          className="flex h-full w-full items-center justify-center rounded-full font-semibold"
          style={{
            background: "var(--lt-surface-2)",
            boxShadow: "inset 0 0 0 1px var(--lt-line-strong)",
            fontSize: Math.max(7, Math.round(size * 0.36)),
            letterSpacing: "0",
            color: "var(--lt-text-2)",
          }}
        >
          {initials(symbol || label)}
        </span>
      )}
      {badge && size >= 20 && (
        <img
          src={badge}
          alt=""
          width={badgeSize}
          height={badgeSize}
          className="absolute rounded-full"
          style={{ right: -2, bottom: -2, boxShadow: "0 0 0 1.5px var(--lt-surface-1)" }}
          draggable={false}
        />
      )}
    </span>
  );
}

/** Neutral icon for an asset without a registry record: never a branded logo, whatever its label says. */
export function UnknownAssetIcon({ size = 20 }: { size?: 16 | 20 | 28 | 36 }) {
  return (
    <span
      aria-hidden="true"
      data-icon="unknown"
      className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-ink-3"
      style={{
        width: size,
        height: size,
        boxShadow: "inset 0 0 0 1px var(--lt-line-strong)",
        fontSize: Math.max(7, Math.round(size * 0.5)),
      }}
    >
      ?
    </span>
  );
}

export function NodeIcon({ node, size = 20, dim }: { node: GraphNode; size?: 16 | 20 | 28 | 36; dim?: boolean }) {
  if (node.type === "asset" && node.flags.includes("unknown-backing")) return <UnknownAssetIcon size={size} />;
  if (node.type === "opaque") {
    return (
      <span
        aria-hidden="true"
        className="hatch-loss inline-block shrink-0 rounded-full"
        style={{ width: size, height: size, boxShadow: "inset 0 0 0 1px var(--lt-loss)" }}
      />
    );
  }
  return (
    <TokenIcon
      symbol={node.symbol ?? null}
      label={node.label}
      seed={node.id}
      chainId={node.chainId ?? null}
      size={size}
      dim={dim}
      entityId={node.id}
    />
  );
}
