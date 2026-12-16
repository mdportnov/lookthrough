import { fitLabel } from "../lib/names.ts";

/**
 * Exposure diagram labels (§3.3.2 rule 7): bare type with a halo, no plates. A name wraps to two lines before it
 * is shortened; shortening goes full name → registry short name → protocol prefix dropped → middle ellipsis for
 * pairs → end ellipsis (never under 6 characters). Labels of one column never overlap: the larger node wins the
 * slot, the smaller one drifts a little or falls back to one line, else it is hidden and shown on hover.
 */

export const LABEL = { nameLine: 16, valueLine: 15, gap: 2, drift: 16 } as const;

export type Measure = (text: string) => number;

let ctx: OffscreenCanvasRenderingContext2D | null | undefined;
/** Text width at the label font (Geist 13/500); a character estimate where no canvas exists (tests). */
export const measureName: Measure = (text) => {
  if (ctx === undefined) {
    ctx = typeof OffscreenCanvas === "undefined" ? null : new OffscreenCanvas(1, 1).getContext("2d");
    if (ctx) ctx.font = '500 13px "Geist Variable", Geist, system-ui, sans-serif';
  }
  return ctx ? ctx.measureText(text).width : text.length * 7;
};

const PROTOCOL_PREFIX = /^(Aave v3|Morpho|Fluid|Maple|Sky|Spark|Euler|Compound v3)\s+/;

function wrapTwo(text: string, max: number, measure: Measure): [string, string] | null {
  const words = text.split(/\s+/);
  if (words.length < 2) return null;
  for (let i = words.length - 1; i >= 1; i--) {
    const a = words.slice(0, i).join(" ");
    const b = words.slice(i).join(" ");
    if (measure(a) <= max && measure(b) <= max) return [a, b];
  }
  return null;
}

function ellipsize(text: string, max: number, measure: Measure): string {
  if (measure(text) <= max) return text;
  for (let n = text.length - 1; n >= 6; n--) {
    const t = fitLabel(text, n);
    if (measure(t) <= max) return t;
  }
  return fitLabel(text, 6);
}

export type FittedName = { lines: string[]; shortened: boolean };

/** The name in at most `maxLines` lines of `max` px. */
export function fitName(name: string, short: string, max: number, maxLines: 1 | 2, measure: Measure = measureName) {
  const unprefixed = short.replace(PROTOCOL_PREFIX, "");
  // "Fluid USDC" → "USDC" when the column already says vault; never "Sky reserves: …" → "reserves: …"
  const candidates = [name, short, /^[A-Z0-9]/.test(unprefixed) ? unprefixed : short].filter(
    (c, i, all) => c && all.indexOf(c) === i,
  );
  for (const [i, c] of candidates.entries()) {
    if (measure(c) <= max) return { lines: [c], shortened: i > 0 } satisfies FittedName;
    if (maxLines === 2) {
      const two = wrapTwo(c, max, measure);
      if (two) return { lines: two, shortened: i > 0 } satisfies FittedName;
    }
  }
  const last = candidates[candidates.length - 1] ?? name;
  if (maxLines === 2) {
    const words = last.split(/\s+/);
    // first line takes whole words, the remainder is ellipsized on the second
    for (let i = words.length - 1; i >= 1; i--) {
      const a = words.slice(0, i).join(" ");
      if (measure(a) <= max) return { lines: [a, ellipsize(words.slice(i).join(" "), max, measure)], shortened: true };
    }
  }
  return { lines: [ellipsize(last, max, measure)], shortened: true } satisfies FittedName;
}

export type LabelNode = {
  id: string;
  col: number;
  y: number;
  h: number;
  usd: number;
  name: string;
  short: string;
  /** value line, e.g. "$6.09k · Morpho vault" */
  value: string;
  /** compact value for the one-line form, e.g. "$6.09k" */
  compact: string;
  maxWidth: number;
  pinned?: boolean;
};

export type PlacedLabel = {
  id: string;
  top: number;
  height: number;
  /** "block": name lines + value line; "inline": one line "Name · $x" */
  form: "block" | "inline";
  lines: string[];
  shortened: boolean;
  /** the value line of a block label, trailing parts dropped until it fits */
  value: string;
};

function fitValue(value: string, max: number, measure: Measure): string {
  const parts = value.split(" · ");
  while (parts.length > 1 && measure(parts.join(" · ")) * 0.92 > max) parts.pop();
  return parts.join(" · ");
}

const blockHeight = (nameLines: number) => nameLines * LABEL.nameLine + LABEL.valueLine;

/** Places labels column by column; returns only the visible ones. */
export function placeLabels(
  nodes: LabelNode[],
  bounds: { top: number; bottom: number },
  measure: Measure = measureName,
): Map<string, PlacedLabel> {
  const out = new Map<string, PlacedLabel>();
  const byCol = new Map<number, LabelNode[]>();
  for (const n of nodes) byCol.set(n.col, [...(byCol.get(n.col) ?? []), n]);
  for (const list of byCol.values()) {
    const taken: { top: number; bottom: number }[] = [];
    const free = (top: number, h: number) =>
      top >= bounds.top && top + h <= bounds.bottom && !taken.some((t) => top < t.bottom + 2 && top + h > t.top - 2);
    const slot = (n: LabelNode, h: number): number | null => {
      const centre = n.y + n.h / 2;
      // tall bars keep the label at the top of the bar, small ones centre it
      const want = n.h >= h + 8 ? n.y + 2 : centre - h / 2;
      const lo = Math.min(want, n.y) - LABEL.drift;
      const hi = Math.max(want, n.y + n.h - h) + LABEL.drift;
      const cands = [want, ...taken.flatMap((t) => [t.bottom + 3, t.top - 3 - h])]
        .filter((c) => c >= lo && c <= hi)
        .sort((a, b) => Math.abs(a - want) - Math.abs(b - want));
      return cands.find((c) => free(c, h)) ?? null;
    };
    const order = [...list].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.usd - a.usd);
    for (const n of order) {
      const valueW = measure(` · ${n.compact}`);
      const value = fitValue(n.value, n.maxWidth, measure);
      const forms: Omit<PlacedLabel, "top">[] = [];
      const two = fitName(n.name, n.short, n.maxWidth, 2, measure);
      const one = fitName(n.name, n.short, n.maxWidth, 1, measure);
      const block2 = { id: n.id, height: blockHeight(two.lines.length), form: "block" as const, value, ...two };
      const block1 = { id: n.id, height: blockHeight(1), form: "block" as const, value, ...one };
      const inline = fitName(n.name, n.short, Math.max(48, n.maxWidth - valueW), 1, measure);
      const inlineForm = { id: n.id, height: LABEL.nameLine, form: "inline" as const, value: n.compact, ...inline };
      // a tall bar gets the full block; a thin one prefers one line, unless that line would cut the name
      if (n.h >= 24 || n.pinned) forms.push(block2, block1);
      if (!inline.shortened) forms.push(inlineForm);
      forms.push(block2, block1, inlineForm);
      for (const f of forms) {
        const top = slot(n, f.height);
        if (top === null) continue;
        taken.push({ top, bottom: top + f.height });
        out.set(n.id, { ...f, top });
        break;
      }
    }
  }
  return out;
}
