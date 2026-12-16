import { Fragment, type ReactNode } from "react";
import { type HelpTopic, popoverParts } from "./topics.ts";

/** Inline `code` from the copy registry becomes <code>; everything else is plain text. */
export function RichText({ text }: { text: string }) {
  let offset = 0;
  // empty pieces (text that starts or ends with code) would share an offset key with their neighbour
  const parts = text
    .split(/(`[^`]+`)/g)
    .filter((p) => p !== "")
    .map((p) => {
      const at = offset;
      offset += p.length;
      return { p, at };
    });
  return (
    <>
      {parts.map(({ p, at }) =>
        p.startsWith("`") && p.endsWith("`") ? (
          <code key={at}>{p.slice(1, -1)}</code>
        ) : (
          <Fragment key={at}>{p}</Fragment>
        ),
      )}
    </>
  );
}

const LABELS = {
  what: "What it is",
  how: "How it is computed",
  use: "How to use it",
  caveats: "Keep in mind",
} as const;

function Part({ k, text, dense }: { k: keyof typeof LABELS; text: string; dense: boolean }) {
  return (
    <div className={dense ? "grid gap-0.5" : "grid gap-1"}>
      <dt className="text-label font-medium text-ink-3">{LABELS[k]}</dt>
      <dd className={`${dense ? "text-body-sm" : "text-body"} text-pretty text-ink-2`}>
        <RichText text={text} />
      </dd>
    </div>
  );
}

/** The four fixed parts (§4.1). Popover: word-limited; panel and /help: complete. */
export function HelpBody({ topic, full = false }: { topic: HelpTopic; full?: boolean }): ReactNode {
  const p = full ? { what: topic.what, how: topic.how, use: topic.use, caveats: topic.caveats } : popoverParts(topic);
  const dense = !full;
  return (
    <dl className={`grid ${dense ? "gap-2.5" : "gap-4"}`}>
      <Part k="what" text={p.what} dense={dense} />
      {p.how && <Part k="how" text={p.how} dense={dense} />}
      {p.use && <Part k="use" text={p.use} dense={dense} />}
      {p.caveats && <Part k="caveats" text={p.caveats} dense={dense} />}
    </dl>
  );
}
