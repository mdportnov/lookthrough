/**
 * An external link target only if it is an absolute https URL; anything else (`javascript:`, `data:`,
 * `http:`, relative, malformed) gets no link at all. Render the result with
 * `target="_blank" rel="noopener noreferrer"`.
 */
export function safeHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}
