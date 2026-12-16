/** Vertical metrics of a map label, px (Geist 12 / Geist Mono 11.5). */
export const LABEL_METRICS = { name: 15, value: 14, sub: 13, gap: 3, charW: 6.5, icon: 22 } as const;

export type LabelInput = {
  id: string;
  col: number;
  y0: number;
  y1: number;
  /** label text used for width estimates */
  name: string;
  /** px available to the right of the bar before the next column */
  maxWidth: number;
  /** an extra muted line under the name (opaque nodes) */
  sub?: boolean;
  /** larger wins a contested slot */
  weight: number;
  /** always placed (wallet, positions, nodes on the loss path); others yield */
  pinned?: boolean;
  icon?: boolean;
};

export type LabelPlacement = { top: number; lines: 1 | 2; visible: boolean; height: number };

export function labelHeight(lines: 1 | 2, sub = false): number {
  return lines * LABEL_METRICS.name + LABEL_METRICS.value + (sub ? LABEL_METRICS.sub : 0);
}

function wantsTwoLines(l: LabelInput): boolean {
  const textW = l.name.length * LABEL_METRICS.charW + (l.icon ? LABEL_METRICS.icon : 0);
  return textW > l.maxWidth;
}

function desiredTop(l: LabelInput, height: number): number {
  const h = l.y1 - l.y0;
  // tall bars: label hugs the top of the bar; thin bars: centred on it
  return h >= height + 4 ? l.y0 + 1 : (l.y0 + l.y1) / 2 - height / 2;
}

/**
 * Collision-free label placement, column by column. Labels are placed in order of weight (pinned first);
 * each takes the free slot nearest to its bar within a drift limit, else stays hidden until hovered or
 * focused. A long name gets two lines when the slot has room, else it truncates to one.
 */
export function layoutLabels(
  labels: LabelInput[],
  bounds: { top: number; bottom: number },
): Map<string, LabelPlacement> {
  const out = new Map<string, LabelPlacement>();
  const byCol = new Map<number, LabelInput[]>();
  for (const l of labels) byCol.set(l.col, [...(byCol.get(l.col) ?? []), l]);
  for (const list of byCol.values()) {
    const taken: [number, number][] = [];
    const order = [...list].sort(
      (a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.weight - a.weight || a.y0 - b.y0,
    );
    for (const l of order) {
      const options: (1 | 2)[] = wantsTwoLines(l) ? [2, 1] : [1];
      let placed: LabelPlacement | null = null;
      for (const lines of options) {
        const height = labelHeight(lines, l.sub);
        const want = Math.min(Math.max(desiredTop(l, height), bounds.top), bounds.bottom - height);
        const drift = Math.max(14, (l.y1 - l.y0) / 2 + 8);
        const top = nearestFree(want, height, taken, drift, bounds);
        if (top !== null) {
          placed = { top, lines, visible: true, height };
          break;
        }
      }
      if (!placed && l.pinned) {
        const height = labelHeight(1, l.sub);
        placed = { top: desiredTop(l, height), lines: 1, visible: true, height };
      }
      if (placed) {
        taken.push([placed.top - LABEL_METRICS.gap, placed.top + placed.height + LABEL_METRICS.gap]);
        out.set(l.id, placed);
      } else {
        const height = labelHeight(1, l.sub);
        out.set(l.id, { top: desiredTop(l, height), lines: 1, visible: false, height });
      }
    }
  }
  return out;
}

function overlaps(top: number, height: number, taken: [number, number][]): boolean {
  return taken.some(([a, b]) => top < b && top + height > a);
}

function nearestFree(
  want: number,
  height: number,
  taken: [number, number][],
  drift: number,
  bounds: { top: number; bottom: number },
): number | null {
  if (!overlaps(want, height, taken)) return want;
  const candidates = taken
    .flatMap(([a, b]) => [b, a - height])
    .filter((t) => t >= bounds.top && t + height <= bounds.bottom && Math.abs(t - want) <= drift)
    .sort((x, y) => Math.abs(x - want) - Math.abs(y - want));
  for (const t of candidates) if (!overlaps(t, height, taken)) return t;
  return null;
}
