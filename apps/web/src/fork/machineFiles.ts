import { executeAtomQuery, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { AuthFilesystemReadScope, AuthFilesystemWriteScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";
import { readEnvironmentScope } from "~/state/session";

import { DESK_FOLDERS_PATH, parseDeskFolders } from "./deskFolders.logic";

/** Text files in one folder: null for one that isn't there, a throw for one that can't be read. */
export interface FolderIo {
  readonly read: (path: string) => Promise<string | null>;
  readonly write: (path: string, text: string) => Promise<void>;
}

/** The files in a machine's `folder`, through its own server; `what` names them in traces. */
export function machineFolder(environmentId: string, folder: string, what: string): FolderIo {
  const id = EnvironmentId.make(environmentId);
  return {
    read: async (path) => {
      if (!readEnvironmentScope(id, AuthFilesystemReadScope)) {
        throw new Error("No read access to the machine's files.");
      }
      const result = await executeAtomQuery(
        appAtomRegistry,
        projectEnvironment.readFile({
          environmentId: id,
          input: { cwd: folder, relativePath: path, allowMissing: true },
        }),
        { label: `Read ${what}`, reportFailure: false, refresh: true },
      );
      if (result._tag === "Failure" || result.value.truncated) {
        throw new Error("Couldn't read " + path);
      }
      return result.value.exists === false ? null : result.value.contents;
    },
    write: async (path, text) => {
      if (!readEnvironmentScope(id, AuthFilesystemWriteScope)) {
        throw new Error("No write access to the machine's files.");
      }
      const result = await runAtomCommand(
        appAtomRegistry,
        projectEnvironment.writeFile,
        { environmentId: id, input: { cwd: folder, relativePath: path, contents: text } },
        { label: `Save ${what}`, reportFailure: false },
      );
      if (result._tag === "Failure") throw new Error("Couldn't write " + path);
    },
  };
}

/**
 * The bot folders a machine declares, [] when it declares none, "unreadable" when its declaration
 * can't be parsed, or null when it can't be asked (no file access, or the read failed).
 */
export async function readDeskFolders(
  environmentId: string,
): Promise<string[] | "unreadable" | null> {
  // The server expands `~/` to its own account's home; the folder only frames errors.
  const read = machineFolder(environmentId, "/", "bot folders").read(DESK_FOLDERS_PATH);
  const text = await read.catch(() => undefined);
  if (text === undefined) return null;
  return text === null ? [] : parseDeskFolders(text);
}
