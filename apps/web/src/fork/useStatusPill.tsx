import { useGT } from "gt-react";
import { CircleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { ComposerBannerStackItem } from "~/components/chat/ComposerBannerStack";
import { getThreadErrorBannerMessage } from "~/components/chat/ThreadErrorBanner";

import { errorHasOwnAction } from "./errorRow";
import type { StatusPillItem } from "./StatusPill";
import { shownPillItem, useStatusPillStore } from "./statusPill";

const firstLine = (text: string): string | null => text.trim().split("\n")[0]?.trim() || null;

export function useStatusPill(input: {
  readonly threadKey: string;
  /** An Inbox ask is over the thread: its own layers win, so everything starts folded. */
  readonly overAsk: boolean;
  readonly error: {
    readonly id: string;
    readonly text: string;
    readonly code: string | null;
    readonly body: ReactNode;
  } | null;
  readonly notices: ReadonlyArray<ComposerBannerStackItem>;
}): {
  readonly items: ReadonlyArray<StatusPillItem>;
  readonly shown: StatusPillItem | null;
} {
  const gt = useGT();
  const choice = useStatusPillStore((state) => state.shown[input.threadKey]);
  const items: ReadonlyArray<StatusPillItem> = [
    ...(input.error === null
      ? []
      : [
          {
            kind: "folding" as const,
            id: `error:${input.error.id}`,
            waits: false,
            ...(errorHasOwnAction(input.error.code)
              ? {
                  variant: "warning" as const,
                  icon: <CircleAlertIcon className="text-warning" />,
                  label: gt`Usage limit reached`,
                  detail: null,
                }
              : {
                  variant: "error" as const,
                  icon: <CircleAlertIcon className="text-error" />,
                  label: gt({ context: "noun, the thread's last error" })`Error`,
                  detail: firstLine(getThreadErrorBannerMessage(input.error.text)),
                }),
            since: null,
            startsOpen: !input.overAsk,
            body: input.error.body,
          },
        ]),
    ...input.notices.map((notice) => ({
      kind: "notice" as const,
      id: `notice:${notice.id}`,
      waits: false,
      notice,
    })),
  ];
  return { items, shown: shownPillItem(items, choice) };
}
