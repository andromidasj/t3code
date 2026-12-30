/**
 * Where an environment declares its Board: a file in the server account's home, read through
 * the stock server's file read (which expands `~/`). bot-desk's board.py writes it on every
 * build, so a machine that builds a Board shows it to every client connected to it.
 */
export const DESK_FOLDERS_PATH = "~/.t3/board.json";

/**
 * The absolute Board folders a declaration names, in its order, each once; "unreadable" for
 * invalid JSON or a top level that isn't a declaration, a failed read rather than no Boards.
 */
export function parseDeskFolders(text: string): string[] | "unreadable" {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return "unreadable";
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "unreadable";
  const record = value as Record<string, unknown>;
  if ("boards" in record ? !Array.isArray(record.boards) : !("folder" in record)) {
    return "unreadable";
  }
  const entries = Array.isArray(record.boards) ? record.boards : [record];
  const folders = entries.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null) return [];
    const folder = (entry as Record<string, unknown>).folder;
    if (typeof folder !== "string") return [];
    const trimmed = folder.trim().replace(/\/(?:data\.json)?$/, "");
    return trimmed.startsWith("/") && trimmed.length > 1 ? [trimmed] : [];
  });
  return [...new Set(folders)];
}
