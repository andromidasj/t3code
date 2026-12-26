import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";

import ChatMarkdown from "~/components/ChatMarkdown";
import { fileMarkdownBaseDir } from "~/components/files/FileMarkdownPreview";

/** A Markdown file drawn whole; the app's file preview draws it in pieces, which quotes can't span. */
export function WholeFileMarkdown(props: {
  readonly cwd: string;
  readonly relativePath: string;
  readonly text: string;
  readonly threadRef: ScopedThreadRef;
}) {
  return (
    <ChatMarkdown
      text={maskMarkdownFrontmatter(props.text)}
      cwd={props.cwd}
      imageBaseDir={fileMarkdownBaseDir(props.cwd, props.relativePath)}
      threadRef={props.threadRef}
      workspaceMutationId={null}
      className="mx-auto max-w-4xl px-6 py-5"
    />
  );
}
