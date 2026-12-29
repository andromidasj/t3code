import {
  approvalTextParts,
  pushHooksApprovalRows,
} from "@t3tools/client-runtime/state/thread-requests";
import type { ProviderApprovalPushHooks } from "@t3tools/contracts/providerPolicy";
import { useMessages } from "gt-react";

/** The text as it will run, naming the characters a screen would not draw. */
function WholeText({ text }: { text: string }) {
  const { parts, hiddenLength } = approvalTextParts(text);
  // Too long to name them all, it is at least all there.
  if (hiddenLength > 0) return text;
  return parts.map((part, index) =>
    part.named ? (
      // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and two may read alike
      <span key={index} className="rounded-xs bg-warning-surface text-warning-foreground">
        {part.text}
      </span>
    ) : (
      part.text
    ),
  );
}

/** The branch and hooks a push hooks approval names, under its question. */
export function PushHooksApprovalDetails({ pushHooks }: { pushHooks: ProviderApprovalPushHooks }) {
  const m = useMessages();
  return (
    <dl
      className="grid min-w-0 grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs text-muted-foreground"
      data-approval-detail="push-hooks"
    >
      {pushHooksApprovalRows(pushHooks, m).map((row, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- rows never reorder and two hooks may read alike
        <div key={index} className="contents">
          <dt className="text-foreground/80">{row.label}</dt>
          <dd className="min-w-0 select-text wrap-anywhere">
            {row.name ? <span className="me-2 text-foreground">{row.name}</span> : null}
            <code className="whitespace-pre-wrap font-mono text-foreground">
              <WholeText text={row.code} />
            </code>
          </dd>
        </div>
      ))}
    </dl>
  );
}
