import { CircleHelp } from "lucide-react";
import { useHelp } from "./HelpContext.tsx";
import { topic } from "./topics.ts";

/** Receipt → help: "What does this mean?" under a provenance popover (§4.1, relation to the provenance popover). */
export function HelpFooterLink({ id, onOpen }: { id: string; onOpen?: () => void }) {
  const help = useHelp();
  const t = topic(id);
  if (!t) return null;
  return (
    <div className="border-t border-line px-4 py-2.5">
      <button
        type="button"
        onClick={() => {
          onOpen?.();
          help.openPanel(id);
        }}
        className="inline-flex items-center gap-1.5 text-body-sm font-medium text-accent hover:underline"
      >
        <CircleHelp size={14} strokeWidth={1.5} aria-hidden="true" />
        What is {t.title.toLowerCase().startsWith("the ") ? t.title.slice(4) : t.title}?
      </button>
    </div>
  );
}
