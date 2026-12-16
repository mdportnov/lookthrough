import { useState } from "react";
import { explorerAddressUrl, shortAddress } from "../lib/format.ts";

export function AddressChip({ address, chainId, label }: { address: string; chainId?: number; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-line bg-surface-2 py-0.5 pr-1 pl-2.5 font-mono text-label text-ink-2">
      {chainId ? (
        <a
          href={explorerAddressUrl(chainId, address)}
          target="_blank"
          rel="noopener noreferrer"
          title={address}
          className="tnum hover:text-accent"
        >
          {label ?? shortAddress(address)}
        </a>
      ) : (
        <span className="tnum" title={address}>
          {label ?? shortAddress(address)}
        </span>
      )}
      <button
        type="button"
        className="rounded-full px-1.5 text-ink-3 hover:bg-surface-3 hover:text-ink"
        aria-label={`Copy address ${address}`}
        onClick={() => {
          void navigator.clipboard?.writeText(address).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          });
        }}
      >
        {copied ? "copied" : "copy"}
      </button>
    </span>
  );
}
