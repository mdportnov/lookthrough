import { Check, Copy } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useCollect } from "../data/queries.ts";
import { ContractError, SourceError } from "../data/types.ts";
import { Button, Skeleton } from "./ui.tsx";

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={`${label}: ${text}`}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        });
      }}
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-sm text-ink-3 transition-colors duration-75 hover:bg-surface-3 hover:text-ink"
    >
      {copied ? <Check size={14} strokeWidth={1.75} className="text-ok" /> : <Copy size={14} strokeWidth={1.5} />}
    </button>
  );
}

export function Command({ children }: { children: string }) {
  return (
    <div className="flex items-center gap-2 rounded-sm border border-line bg-surface-2 py-1 pr-1 pl-3">
      <code className="min-w-0 flex-1 overflow-x-auto bg-transparent p-0 text-body-sm whitespace-nowrap">
        {children}
      </code>
      <CopyButton text={children} label="Copy command" />
    </div>
  );
}

export function ErrorScreen({ error, title }: { error: unknown; title?: string }) {
  const [copied, setCopied] = useState(false);
  const isContract = error instanceof ContractError;
  const heading =
    title ??
    (isContract
      ? `${error.what} failed validation`
      : error instanceof SourceError
        ? "The data source answered with an error"
        : "Something went wrong");
  const detail = isContract ? error.issues : error instanceof Error ? error.message : String(error);
  const lead = isContract
    ? "The payload does not match the Lookthrough schema, so nothing is shown rather than something wrong. This usually means the web app and the server are different versions."
    : "Lookthrough could not load the data it needs for this screen.";
  return (
    <div className="flex min-h-[50vh] items-center justify-center py-6" data-testid="error-screen" role="alert">
      <div className="panel w-full max-w-2xl overflow-hidden">
        <div className="h-0.5 bg-loss" />
        <div className="p-6">
          <h1 className="text-h3 font-semibold text-ink">{heading}</h1>
          <p className="mt-2 text-body text-ink-2">{lead}</p>
          <pre className="mono-data mt-4 max-h-72 overflow-auto rounded-sm bg-surface-2 p-3 text-body-sm whitespace-pre-wrap text-ink">
            {detail}
          </pre>
          <Button
            className="mt-4"
            onClick={() => {
              void navigator.clipboard?.writeText(`${heading}\n${detail}`).then(() => setCopied(true));
            }}
          >
            {copied ? "Copied" : "Copy details"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="mx-auto flex min-h-[55vh] max-w-[560px] flex-col justify-center gap-4 py-10">{children}</div>;
}

export function NoSnapshot() {
  const collect = useCollect();
  return (
    <Centered>
      <p className="font-serif text-lede text-ink italic">Nothing to look through yet.</p>
      <p className="text-body text-ink-2">The server has no snapshot. Collect the first one now, or from a terminal:</p>
      <Command>pnpm --filter @lookthrough/server exec tsx src/cli.ts collect</Command>
      <div>
        <Button variant="primary" onClick={() => collect.mutate()} disabled={collect.isPending}>
          {collect.isPending ? "Collecting…" : "Collect the first snapshot"}
        </Button>
      </div>
    </Centered>
  );
}

export function ServerDown() {
  return (
    <Centered>
      <p className="font-serif text-lede text-ink italic">Cannot reach the local server at 127.0.0.1:8787.</p>
      <p className="text-body text-ink-2">Start it from the repository root, then retry:</p>
      <Command>pnpm dev</Command>
      <div>
        <Button variant="primary" onClick={() => window.location.reload()}>
          Retry
        </Button>
      </div>
    </Centered>
  );
}

/** First-load skeleton in the shape of a page: title, a hero panel, two panels side by side. No spinner. */
export function PageSkeleton() {
  return (
    <div className="flex flex-col gap-4" role="status" aria-busy="true" aria-label="Loading snapshot">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-4 w-80 max-w-full" />
      <div className="panel mt-2 h-40 p-6">
        <Skeleton className="h-12 w-56" />
        <Skeleton className="mt-4 h-4 w-40" />
      </div>
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="panel h-56 lg:col-span-7" />
        <div className="panel h-56 lg:col-span-5" />
      </div>
    </div>
  );
}

export function LoadingScreen() {
  return <PageSkeleton />;
}
