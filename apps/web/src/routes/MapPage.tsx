import { EXPOSURE_AXES, type ExposureAxisId, PARTITION_AXES } from "@lookthrough/schema";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Figure } from "../components/Figure.tsx";
import { Segmented } from "../components/Segmented.tsx";
import { AXIS_LABELS, useSnapshotIndex } from "../lib/snapshot-index.ts";
import { useMediaQuery } from "../lib/theme.ts";
import { AxisTable } from "../viz/AxisTable.tsx";
import { ExposureMap } from "../viz/ExposureMap.tsx";
import { MapLegend } from "../viz/MapLegend.tsx";
import { NodePanel } from "../viz/NodePanel.tsx";
import {
  axisLinkColors,
  axisNodeGroups,
  buildMapModel,
  linksForPaths,
  propagateLinkColors,
} from "../viz/sankeyModel.ts";

const isAxis = (v: string | null): v is ExposureAxisId => !!v && (EXPOSURE_AXES as readonly string[]).includes(v);

export function MapPage() {
  const index = useSnapshotIndex();
  const snapshot = index.snapshot;
  const [params, setParams] = useSearchParams();
  const axisId: ExposureAxisId = isAxis(params.get("axis")) ? (params.get("axis") as ExposureAxisId) : "collateral";
  const axis = index.axis(axisId);
  const [selected, setSelected] = useState<string | null>(null);
  const [hoverRow, setHoverRow] = useState<string | null>(null);
  const narrow = useMediaQuery("(max-width: 767px)");
  const reduce = useReducedMotion();

  const setAxis = (a: ExposureAxisId) => {
    const next = new URLSearchParams(params);
    next.set("axis", a);
    setParams(next, { replace: true });
  };

  // geometry-independent link ids: build once at a nominal size to resolve colours and path highlights
  const linkIndex = useMemo(() => buildMapModel(snapshot, { width: 1200, height: 600 }).links, [snapshot]);
  const linkColors = useMemo(() => axisLinkColors(axis, linkIndex), [axis, linkIndex]);
  const painted = useMemo(() => propagateLinkColors(linkColors, linkIndex), [linkColors, linkIndex]);
  const rowNodeColors = useMemo(
    () => new Map((axis?.rows ?? []).map((r, i) => [r.nodeId, Math.min(i, 7)] as const)),
    [axis],
  );
  const groupBy = useMemo(
    () => axisNodeGroups(linkColors, linkIndex, rowNodeColors),
    [linkColors, linkIndex, rowNodeColors],
  );
  const externalHighlight = useMemo(() => {
    if (!hoverRow || !axis) return null;
    const row = axis.rows.find((r) => r.nodeId === hoverRow);
    return row ? linksForPaths(row.paths, linkIndex) : null;
  }, [hoverRow, axis, linkIndex]);
  const close = useCallback(() => setSelected(null), []);

  const partition = (PARTITION_AXES as readonly string[]).includes(axisId);

  return (
    <div className="flex flex-col">
      <header className="border-b border-line px-4 pt-6 pb-4 xl:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-h1 font-semibold text-ink">Exposure Map</h1>
            <p className="mt-1.5 font-serif text-lede text-ink-2 italic">
              Every dollar, followed to what it stands on.
            </p>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="eyebrow">Partitioning</span>
            <Segmented
              label="Partitioning axes"
              value={partition ? axisId : ("" as ExposureAxisId)}
              onChange={setAxis}
              options={PARTITION_AXES.map((a) => ({ value: a, label: AXIS_LABELS[a], testId: `axis-${a}` }))}
            />
          </div>
          <span className="hidden h-6 w-px bg-line-strong sm:block" aria-hidden="true" />
          <div className="flex flex-wrap items-center gap-2">
            <span className="eyebrow">Overlapping</span>
            <Segmented
              label="Overlapping axes"
              value={!partition ? axisId : ("" as ExposureAxisId)}
              onChange={setAxis}
              options={EXPOSURE_AXES.filter((a) => !(PARTITION_AXES as readonly string[]).includes(a)).map((a) => ({
                value: a,
                label: AXIS_LABELS[a],
                testId: `axis-${a}`,
              }))}
            />
          </div>
        </div>
        {axis && (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={axisId}
              initial={reduce ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={
                reduce ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, transition: { duration: 0.12 } }
              }
              transition={{ duration: 0.22 }}
              className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-body-sm text-ink-2"
              data-testid="axis-summary"
            >
              {axis.partition ? (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-ok" aria-hidden="true" />
                    Rows partition the portfolio and sum to 100%
                  </span>
                  {axis.nEff && (
                    <span data-testid="n-eff">
                      N<sub>eff</sub>{" "}
                      <span className="font-mono text-ink">
                        <Figure num={axis.nEff} format="number" label="Effective number of exposures" />
                      </span>
                    </span>
                  )}
                </>
              ) : (
                <span className="inline-flex items-center gap-1.5" data-testid="overlap-note">
                  <span className="h-1.5 w-1.5 rounded-full bg-warn" aria-hidden="true" />
                  Rows overlap: one dollar can depend on several rows, sums exceed 100%
                </span>
              )}
              <span>
                Largest{" "}
                <span className="font-mono text-ink">
                  <Figure num={axis.top1Share} format="pct" label="Largest row share" />
                </span>
              </span>
              <span className="text-ink-3">{axis.rows.length} rows</span>
              <span className="text-ink-3" data-testid="grouped-by">
                Columns grouped by {AXIS_LABELS[axisId].toLowerCase()}
              </span>
            </motion.div>
          </AnimatePresence>
        )}
      </header>

      {narrow ? (
        <div className="relative">
          {axis && <AxisTable axis={axis} onSelect={setSelected} selectedId={selected} />}
          <AnimatePresence>
            {selected && <NodePanel key={selected} nodeId={selected} onClose={close} />}
          </AnimatePresence>
        </div>
      ) : (
        <div className="grid min-h-0 grid-cols-1 min-[1680px]:grid-cols-[minmax(0,1fr)_380px]">
          <div className="light-table-grain relative overflow-hidden border-b border-line min-[1680px]:border-r min-[1680px]:border-b-0">
            <div className="px-4 pt-2 xl:px-6">
              <ExposureMap
                snapshot={snapshot}
                height={600}
                linkColors={painted.colors}
                inheritedLinks={painted.inherited}
                rowNodeColors={rowNodeColors}
                groupBy={groupBy}
                externalHighlight={externalHighlight}
                selectedId={selected}
                onSelect={setSelected}
              />
            </div>
            <MapLegend />
            <AnimatePresence>
              {selected && <NodePanel key={selected} nodeId={selected} onClose={close} />}
            </AnimatePresence>
          </div>
          <aside className="bg-surface-1">
            <div className="flex items-baseline justify-between px-4 pt-4 pb-2">
              <h2 className="text-h3 font-semibold text-ink">{AXIS_LABELS[axisId]}</h2>
              <span className="text-label text-ink-3">hover a row to trace it</span>
            </div>
            {axis && (
              <AxisTable axis={axis} onHoverRow={setHoverRow} onSelect={setSelected} selectedId={selected} dense />
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
