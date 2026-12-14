import { T, useGT } from "gt-react";
import { useState } from "react";
import { SettingsRow } from "~/components/settings/settingsLayout";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useEnvironments } from "~/state/environments";
import { useProjects } from "~/state/entities";
import { BoardHeaderMenu } from "./boardRows";
import { boardFilePrefix, parseBoardFile, useBoardFile } from "./boardSource";
import { readBoard as testBoardFile, useBoardData } from "./boardData";

export function BoardEnvironmentSettings({ onDisconnect }: { onDisconnect: () => void }) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const projects = useProjects();
  const [file, setFile] = useBoardFile();
  const current = parseBoardFile(file);
  const board = useBoardData(true);
  const [machine, setMachine] = useState(current?.environmentId ?? "");
  const [folder, setFolder] = useState(current?.folder ?? "");
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const roots = new Set(
    (board.data?.desks ?? []).flatMap((desk) =>
      desk.items.map((item) => item.path.split("/open/")[0]),
    ),
  );
  const matches = projects.filter(
    (project) => roots.has(project.workspaceRoot) && !project.archivedAt,
  );
  const machines = new Set(matches.map((project) => project.environmentId));
  const suggested = machines.size === 1 ? matches[0] : undefined;
  const environmentId = machine || suggested?.environmentId || environments[0]?.environmentId || "";
  const suggestion = matches
    .find((project) => project.environmentId === environmentId)
    ?.workspaceRoot.replace(/\/[^/]+\/?$/, "/.board");
  const path = (folder || suggestion || "").trim().replace(/\/(data\.json)?$/, "");
  const next = boardFilePrefix + environmentId + path;
  const check = async () => {
    setTesting(true);
    setError(null);
    const result = await testBoardFile(next);
    setTesting(false);
    if (result.ok) setFile(next);
    else setError(result.error);
  };
  return (
    <SettingsRow
      devicePreference
      title={gt`Board from environment`}
      description={gt`Read data.json through T3. Disconnect to use the saved address or local folder again.`}
      status={
        error ||
        (file && board.error) ||
        (current
          ? (environments.find((e) => e.environmentId === current.environmentId)?.label ??
            current.environmentId)
          : null)
      }
      control={
        <div className="flex w-full flex-col gap-2 sm:w-80">
          <div className="flex flex-wrap items-center gap-2">
            <BoardHeaderMenu
              label={gt`Environment`}
              value={environmentId}
              onChange={(value) => {
                if (testing) return;
                setMachine(value);
                setFolder("");
                setError(null);
              }}
              options={[
                ...environments.map((e) => ({
                  value: e.environmentId as string,
                  label: e.label,
                })),
                ...(environmentId && !environments.some((e) => e.environmentId === environmentId)
                  ? [{ value: environmentId, label: gt`Offline` }]
                  : []),
              ]}
            />
            {file && (
              <Button
                size="xs"
                variant="ghost"
                disabled={testing}
                onClick={() => {
                  setFile("");
                  setError(null);
                  onDisconnect();
                }}
              >
                <T>Disconnect</T>
              </Button>
            )}
          </div>
          <div className="flex items-center gap-1">
            <Input
              size="sm"
              disabled={testing}
              value={folder}
              placeholder={suggestion ?? "/path/to/.board"}
              aria-label={gt`Board folder`}
              onChange={(e) => {
                setFolder(e.target.value);
                setError(null);
              }}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={!environmentId || !path.startsWith("/") || testing || next === file}
              onClick={() => void check()}
            >
              <T>Connect</T>
            </Button>
          </div>
        </div>
      }
    />
  );
}
