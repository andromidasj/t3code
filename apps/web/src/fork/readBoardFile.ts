import { parseScopedProjectKey } from "@t3tools/client-runtime/environment";
import { executeAtomQuery, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  EnvironmentId,
} from "@t3tools/contracts";
import { msg } from "gt-react";

import { m } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { waitForProject } from "~/state/entities";
import { projectEnvironment } from "~/state/projects";
import { readEnvironmentScope } from "~/state/session";

import type { MetricsIo } from "./homeMetricsFile";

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
  if (!ref) throw new Error(m(msg("Connect to the Board project or choose another one.")));
  const project = await waitForProject(ref);
  return {
    environmentId: project.environmentId,
    cwd: project.workspaceRoot,
    relativePath: file.relativePath,
  };
}

export async function readBoardFile(file: BoardFile): Promise<string> {
  const { environmentId, cwd, relativePath } = await resolveBoardFile(file);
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

/** Reads and writes files beside the Board's data.json, through the same environment. */
export function boardSiblingIo(file: BoardFile): MetricsIo {
  const locate = async (name: string) => {
    const { environmentId, cwd, relativePath } = await resolveBoardFile(file);
    const slash = relativePath.lastIndexOf("/");
    return { environmentId, cwd, relativePath: relativePath.slice(0, slash + 1) + name };
  };
  return {
    read: async (name) => {
      const { environmentId, cwd, relativePath } = await locate(name);
      if (!readEnvironmentScope(environmentId, AuthFilesystemReadScope)) {
        throw new Error("No file access to the Board environment.");
      }
      const result = await executeAtomQuery(
        appAtomRegistry,
        projectEnvironment.readFile({
          environmentId,
          input: { cwd, relativePath, allowMissing: true },
        }),
        { label: "Read Home metrics", reportFailure: false, refresh: true },
      );
      if (result._tag === "Failure" || result.value.truncated) {
        throw new Error("Couldn't read " + relativePath);
      }
      return result.value.exists === false ? null : result.value.contents;
    },
    write: async (name, text) => {
      const { environmentId, cwd, relativePath } = await locate(name);
      if (!readEnvironmentScope(environmentId, AuthFilesystemWriteScope)) {
        throw new Error("No write access to the Board environment.");
      }
      const result = await runAtomCommand(
        appAtomRegistry,
        projectEnvironment.writeFile,
        { environmentId, input: { cwd, relativePath, contents: text } },
        { label: "Save Home metrics", reportFailure: false },
      );
      if (result._tag === "Failure") throw new Error("Couldn't write " + relativePath);
    },
  };
}
