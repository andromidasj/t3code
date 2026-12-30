import { parseScopedProjectKey } from "@t3tools/client-runtime/environment";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import { AuthFilesystemReadScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { getMessages, msg } from "gt-react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { waitForProject } from "~/state/entities";
import { projectEnvironment } from "~/state/projects";
import { readEnvironmentScope } from "~/state/session";

import { machineFolder, type FolderIo } from "./machineFiles";

export type BoardFile =
  | { projectKey: string; relativePath: string }
  | { environmentId: string; folder: string };

async function resolveBoardFile(file: BoardFile) {
  if ("folder" in file) {
    return {
      environmentId: EnvironmentId.make(file.environmentId),
      cwd: file.folder,
      relativePath: "data.json",
    };
  }
  const ref = parseScopedProjectKey(file.projectKey);
  if (!ref) {
    const m = await getMessages();
    throw new Error(m(msg("Connect to the Board project or choose another one.")));
  }
  const project = await waitForProject(ref);
  return {
    environmentId: project.environmentId,
    cwd: project.workspaceRoot,
    relativePath: file.relativePath,
  };
}

export async function readBoardFile(file: BoardFile): Promise<string> {
  const { environmentId, cwd, relativePath } = await resolveBoardFile(file);
  const m = await getMessages();
  if (!readEnvironmentScope(environmentId, AuthFilesystemReadScope)) {
    throw new Error(m(msg("Connect to the Board environment with file access.")));
  }
  const result = await executeAtomQuery(
    appAtomRegistry,
    projectEnvironment.readFile({
      environmentId,
      input: { cwd, relativePath, allowMissing: true },
    }),
    { label: "Read Board data", reportFailure: false, refresh: true },
  );
  if (result._tag === "Failure") {
    throw new Error(m(msg("Couldn't read the Board file. Check the connection and file path.")));
  }
  if (result.value.truncated)
    throw new Error(m(msg("The Board file exceeds the server's read limit.")));
  if (result.value.exists === false) throw new Error(m(msg("No data.json in this folder.")));
  return result.value.contents;
}

/**
 * Reads and writes files beside the Board's data.json, through the same environment; `what` names
 * them in traces.
 */
export function boardSiblingIo(file: BoardFile, what = "Home metrics"): FolderIo {
  const beside = async () => {
    const { environmentId, cwd, relativePath } = await resolveBoardFile(file);
    return {
      folder: machineFolder(environmentId, cwd, what),
      prefix: relativePath.slice(0, relativePath.lastIndexOf("/") + 1),
    };
  };
  return {
    read: async (name) => {
      const { folder, prefix } = await beside();
      return folder.read(prefix + name);
    },
    write: async (name, text) => {
      const { folder, prefix } = await beside();
      await folder.write(prefix + name, text);
    },
  };
}
