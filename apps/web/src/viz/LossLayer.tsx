import type { TraceStep } from "@lookthrough/schema";
import { scaleQuantize } from "d3-scale";
import { motion } from "motion/react";
import { linkEnds, type MapLink, type MapModel, type MapNode, nodeOf, ribbonPath } from "./sankeyModel.ts";

export const WAVE_STEP_MS = 260;
const WAVE_DELAY_MS = 120;
const EASE_WAVE = [0.4, 0, 0.2, 1] as const;

export type LossState = {
  trace: TraceStep[];
  /** changes only on an explicit replay or a new scenario: the wave restarts from zero */
  replayKey: string;
  reduced: boolean;
  /** last trace step per node, for labels */
  nodeLoss: Map<string, TraceStep>;
};

export const lossRamp = scaleQuantize<string>()
  .domain([0, 1])
  .range([0, 1, 2, 3, 4, 5, 6].map((i) => `var(--lt-loss-${i})`));

export function buildLossState(trace: TraceStep[], replayKey: string, reduced: boolean): LossState {
  const nodeLoss = new Map<string, TraceStep>();
  for (const s of trace) {
    const prev = nodeLoss.get(s.nodeId);
    if (!prev || s.step >= prev.step) nodeLoss.set(s.nodeId, s);
  }
  return { trace, replayKey, reduced, nodeLoss };
}

export function waveDuration(trace: TraceStep[]): number {
  const last = trace.reduce((m, s) => Math.max(m, s.step), 0);
  return WAVE_DELAY_MS + (last + 2) * WAVE_STEP_MS;
}

type Overlay = { key: string; link: MapLink; step: number; lossUsd: number };

function overlays(model: MapModel, trace: TraceStep[]): Overlay[] {
  const byId = new Map(model.links.map((l) => [l.id, l]));
  const out: Overlay[] = [];
  for (const s of trace) {
    if (s.viaEdgeId && s.lossUsd > 0) {
      const link = byId.get(s.viaEdgeId);
      if (link) out.push({ key: `${s.step}:${s.nodeId}:${s.viaEdgeId}`, link, step: s.step, lossUsd: s.lossUsd });
    }
    if (s.rule === "position_loss" || (s.rule === "direct_revaluation" && s.nodeId.startsWith("position:"))) {
      const holds = model.links.find((l) => l.edge.kind === "holds" && nodeOf(l.target) === s.nodeId);
      if (holds && s.lossUsd > 0) out.push({ key: `w:${s.nodeId}`, link: holds, step: s.step + 1, lossUsd: s.lossUsd });
    }
  }
  return out;
}

/** The loss wave: red ribbons travel from the shocked node towards the wallet, one trace step at a time. */
export function LossRibbons({ model, loss }: { model: MapModel; loss: LossState }) {
  const items = overlays(model, loss.trace);
  return (
    <g fill="none" key={loss.replayKey} data-testid="loss-wave">
      {items.map((o) => {
        const { x0, y0, x1, y1 } = linkEnds(o.link);
        const ky = (o.link.width ?? 0) / Math.max(1, o.link.value);
        const w = Math.max(1.5, Math.min(o.link.width ?? 0, o.lossUsd * ky));
        const d = ribbonPath(x0, y0, x1, y1, true);
        const delay = (WAVE_DELAY_MS + o.step * WAVE_STEP_MS) / 1000;
        const dur = WAVE_STEP_MS / 1000;
        return (
          <g key={o.key}>
            <motion.path
              d={d}
              stroke="var(--lt-loss-4)"
              initial={loss.reduced ? false : { pathLength: 0, strokeWidth: w }}
              animate={{ pathLength: 1, strokeWidth: w }}
              transition={{
                pathLength: { delay, duration: dur, ease: EASE_WAVE },
                strokeWidth: { duration: 0.22, ease: [0.2, 0, 0, 1] },
              }}
              style={{ opacity: 0.9 }}
            />
            {!loss.reduced && (
              <motion.path
                d={d}
                stroke="var(--lt-loss-6)"
                strokeWidth={w}
                strokeLinecap="butt"
                className="glow-loss"
                initial={{ pathLength: 0.14, pathOffset: 0, opacity: 0 }}
                animate={{ pathOffset: [0, 0.86], opacity: [0, 1, 1, 0] }}
                transition={{
                  delay,
                  duration: dur,
                  ease: EASE_WAVE,
                  opacity: { delay, duration: dur, times: [0, 0.1, 0.8, 1] },
                }}
              />
            )}
          </g>
        );
      })}
    </g>
  );
}

/** Node fills tween to the loss ramp when the front arrives, with one ring pulse. */
export function LossNodes({ model, loss }: { model: MapModel; loss: LossState }) {
  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  return (
    <g key={loss.replayKey} data-testid="loss-nodes">
      {[...loss.nodeLoss.values()].map((s) => {
        const n: MapNode | undefined = byId.get(s.nodeId);
        if (!n || s.lossShare <= 0) return null;
        const x = n.x0 ?? 0;
        const y = n.y0 ?? 0;
        const w = (n.x1 ?? 0) - x;
        const h = Math.max(2, (n.y1 ?? 0) - y);
        const delay = (WAVE_DELAY_MS + (s.step + 0.85) * WAVE_STEP_MS) / 1000;
        const fill = lossRamp(s.lossShare);
        return (
          <g key={s.nodeId}>
            <motion.rect
              x={x}
              y={y}
              width={w}
              height={h}
              rx={2}
              initial={loss.reduced ? false : { opacity: 0 }}
              animate={{ opacity: 1, fill }}
              transition={{ delay, duration: 0.18 }}
              fill={fill}
            />
            {!loss.reduced && (
              <motion.rect
                x={x - 2}
                y={y - 2}
                width={w + 4}
                height={h + 4}
                rx={3}
                fill="none"
                stroke="var(--lt-loss)"
                strokeWidth={1}
                style={{ transformBox: "fill-box", transformOrigin: "center" }}
                initial={{ opacity: 0, scale: 1 }}
                animate={{ opacity: [0, 1, 0], scale: [1, 1.06, 1] }}
                transition={{ delay, duration: 0.3 }}
              />
            )}
          </g>
        );
      })}
    </g>
  );
}

export function lossLabelDelay(step: number): number {
  return (WAVE_DELAY_MS + (step + 0.85) * WAVE_STEP_MS) / 1000;
}
