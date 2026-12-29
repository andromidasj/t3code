import type { BoardItemRow } from "./board.logic";
import type { InboxProjectEntry } from "./inbox.logic";

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");

const LINEAR_PROJECT = /https:\/\/linear\.app\/[^/\s]+\/project\/([^/\s)>\]"'?#]+)/gi;

/** Linear's own id at the end of a project's address, which a rename keeps. */
const linearProjects = (text: string): ReadonlySet<string> =>
  new Set(
    Array.from(text.matchAll(LINEAR_PROJECT), ([, id]) => id!.toLowerCase().split("-").at(-1)!),
  );

/**
 * The project an ask is about, when that is plain: its thread works under the project, else a
 * label or something it unblocks names the project, else it links the project in Linear. Its own
 * desk's projects come first. Two that fit equally name none.
 */
export function askProject(
  projects: ReadonlyArray<InboxProjectEntry>,
  row: BoardItemRow,
): InboxProjectEntry | null {
  const { item, desk } = row;
  /** The one that fits; null when several do, undefined when none does. */
  const only = (fits: (entry: InboxProjectEntry) => boolean) => {
    const all = projects.filter(fits);
    const own = all.filter((entry) => entry.project.desk.slug === desk.slug);
    const found = own.length > 0 ? own : all;
    return found.length > 1 ? null : found[0];
  };
  const reached = only((entry) => entry.asks.some((ask) => ask.key === row.key));
  if (reached !== undefined) return reached;
  const names = new Set([...item.labels, ...item.unblocks].map(slug));
  names.delete("");
  const named = only((entry) => names.has(slug(entry.project.name)));
  if (named !== undefined) return named;
  const linked = linearProjects([item.summary, item.body, ...item.unblocks].join("\n"));
  return linked.size === 0
    ? null
    : (only((entry) =>
        [...linearProjects(entry.project.plan.linear ?? "")].some((id) => linked.has(id)),
      ) ?? null);
}
