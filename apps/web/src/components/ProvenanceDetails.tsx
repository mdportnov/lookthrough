import type { Confidence, Fact, Source } from "@lookthrough/schema";
import type { ReactNode } from "react";
import { CHAIN_NAMES, explorerAddressUrl, formatBlock, formatDateTime, relativeTime } from "../lib/format.ts";
import { safeHref } from "../lib/url.ts";
import { AddressChip } from "./AddressChip.tsx";
import type { InlineProvenance } from "./Figure.tsx";

const CONF_STYLE: Record<Confidence, string> = {
  exact: "text-ok bg-ok/12",
  estimate: "text-warn bg-warn/12",
  bound: "text-info bg-info/12",
  unknown: "text-ink-3 bg-ink-3/12",
};

const CONF_GLYPH: Record<Confidence, string> = { exact: "=", estimate: "≈", bound: "≤", unknown: "?" };

export function ConfidenceBadge({ confidence }: { confidence: Confidence }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-label font-medium ${CONF_STYLE[confidence]}`}
      data-testid="confidence-badge"
    >
      <span aria-hidden="true" className="font-mono">
        {CONF_GLYPH[confidence]}
      </span>
      {confidence}
    </span>
  );
}

function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[88px_1fr] gap-3 py-1.5 text-body-sm">
      <dt className="text-ink-3">{k}</dt>
      <dd className="min-w-0 break-words text-ink">{children}</dd>
    </div>
  );
}

const KIND_LABEL: Record<Source["kind"], string> = {
  rpc: "rpc",
  http: "http",
  registry: "registry",
  derived: "derived",
  assumption: "assumption",
  fixture: "fixture",
};

function SourceRows({ source }: { source: Source }) {
  switch (source.kind) {
    case "rpc":
      return (
        <>
          <Row k="Chain">
            <span className="font-mono">
              {CHAIN_NAMES[source.chainId] ?? source.chainId} · block {formatBlock(source.block)}
            </span>
          </Row>
          <Row k="Contract">
            <AddressChip address={source.to} chainId={source.chainId} />
          </Row>
          <Row k="Call">
            <span className="font-mono">
              {source.fn} <span className="text-ink-3">{source.selector}</span>
            </span>
          </Row>
          {source.args && source.args.length > 0 && (
            <Row k="Args">
              <span className="font-mono">{source.args.join(", ")}</span>
            </Row>
          )}
        </>
      );
    case "http":
      return (
        <>
          <Row k="URL">
            <span className="font-mono break-all">{source.url}</span>
          </Row>
          {source.jsonPath && (
            <Row k="JSON path">
              <span className="font-mono">{source.jsonPath}</span>
            </Row>
          )}
          <Row k="Fetched">
            <span className="font-mono" title={source.fetchedAt}>
              {relativeTime(source.fetchedAt)}
            </span>
          </Row>
        </>
      );
    case "registry":
      return (
        <>
          <Row k="File">
            <span className="font-mono">{source.file}</span>
          </Row>
          <Row k="Key">
            <span className="font-mono">{source.key}</span>
          </Row>
          <Row k="Reviewed">
            <span className="font-mono">{source.reviewedAt}</span>
          </Row>
        </>
      );
    case "derived":
      return (
        <>
          <Row k="Formula">
            <span className="font-mono">{source.formula}</span>
          </Row>
          <Row k="Inputs">
            <span className="font-mono text-ink-2">{source.inputs.join(", ")}</span>
          </Row>
        </>
      );
    case "assumption":
      return (
        <>
          <Row k="Assumption">
            <span className="font-mono">{source.name}</span>
          </Row>
          <Row k="Note">{source.note}</Row>
        </>
      );
    case "fixture":
      return (
        <Row k="Note">
          <span className="font-mono text-ink-2">{source.note}</span>
        </Row>
      );
  }
}

function footerLink(source: Source): { href: string; text: string } | null {
  if (source.kind === "rpc") return { href: explorerAddressUrl(source.chainId, source.to), text: "View on explorer" };
  if (source.kind === "http") {
    const href = safeHref(source.url);
    return href ? { href, text: "Open source URL" } : null;
  }
  return null;
}

function Header({ valueText, confidence, isNull }: { valueText: string; confidence: Confidence; isNull: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-line px-4 pt-3 pb-3">
      <div className="min-w-0">
        <div className="eyebrow">Source</div>
        <div className={`mt-1 font-mono text-mono-lg tnum ${isNull ? "text-ink-3" : "text-ink"}`}>{valueText}</div>
      </div>
      {!isNull && <ConfidenceBadge confidence={confidence} />}
    </div>
  );
}

export function FactDetails({
  fact,
  factId,
  valueText,
  isNull,
  nullReason,
  confidence,
}: {
  fact: Fact | undefined;
  factId: string | null;
  valueText: string;
  isNull: boolean;
  nullReason: string;
  confidence: Confidence;
}) {
  const link = fact ? footerLink(fact.source) : null;
  return (
    <div>
      <Header valueText={valueText} confidence={confidence} isNull={isNull} />
      <dl className="px-4 py-2">
        {isNull && <Row k="Why empty">{nullReason}</Row>}
        {fact ? (
          <>
            <Row k="Kind">
              <span className="font-mono" data-testid="source-kind">
                kind: {KIND_LABEL[fact.source.kind]}
              </span>
            </Row>
            <SourceRows source={fact.source} />
            <Row k="As of">
              <span className="font-mono" title={fact.asOf}>
                {formatDateTime(fact.asOf)}
              </span>
            </Row>
            <Row k="Fact">
              <span className="font-mono break-all text-ink-3">{fact.id}</span>
            </Row>
          </>
        ) : (
          <Row k="Fact">
            <span className="font-mono text-ink-3">{factId ? `${factId} (not in snapshot)` : "none"}</span>
          </Row>
        )}
      </dl>
      {link ? (
        <div className="border-t border-line px-4 py-2.5">
          <a
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-body-sm font-medium text-accent hover:underline"
          >
            {link.text} ↗
          </a>
        </div>
      ) : fact?.source.kind === "fixture" ? (
        <div className="border-t border-line px-4 py-2.5 text-label text-ink-3">
          Synthetic demo value: there is no on-chain source to open.
        </div>
      ) : null}
    </div>
  );
}

export function InlineDetails({
  provenance,
  valueText,
  isNull,
  nullReason,
}: {
  provenance: InlineProvenance;
  valueText: string;
  isNull: boolean;
  nullReason: string;
}) {
  return (
    <div>
      <Header valueText={valueText} confidence={provenance.confidence ?? "exact"} isNull={isNull} />
      <dl className="px-4 py-2">
        {isNull && <Row k="Why empty">{nullReason}</Row>}
        <Row k="Kind">
          <span className="font-mono" data-testid="source-kind">
            kind: {provenance.kind}
          </span>
        </Row>
        <Row k="What">{provenance.title}</Row>
        {provenance.rows.map(([k, v]) => (
          <Row key={k} k={k}>
            {v}
          </Row>
        ))}
      </dl>
      {provenance.note && (
        <div className="border-t border-line px-4 py-2.5 text-label text-ink-3">{provenance.note}</div>
      )}
    </div>
  );
}
