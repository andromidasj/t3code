import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { LayersIcon } from "lucide-react";
import { Children, cloneElement, isValidElement, type ComponentProps, type ReactNode } from "react";

import { ContextChipShell } from "~/components/contextChipParts";

import {
  artifactKey,
  artifactLinks,
  formatArtifactLinkHref,
  parseArtifactLinkHref,
  type ArtifactLinkTarget,
} from "./artifactLinks";
import { findArtifact, useKnownArtifacts } from "./artifactsData";
import { openArtifactLink } from "./artifactsView";

/** An artifact link in a sentence: its label, or for a bare address the title and version it names. */
export function ArtifactInlineLink(props: {
  readonly target: ArtifactLinkTarget;
  readonly label: string | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const known = useKnownArtifacts();
  const { target } = props;
  const written = props.label?.trim() ?? "";
  const title = findArtifact(known.values(), artifactKey(target))?.title ?? target.slug;
  const label =
    written !== "" && parseArtifactLinkHref(written) === null
      ? written
      : target.version === null
        ? title
        : gt({ context: "an artifact's title and version number" })`${{ title }} v${{
            version: target.version,
          }}`;
  return (
    <a
      href={formatArtifactLinkHref(target)}
      onClick={(event) => {
        event.preventDefault();
        void openArtifactLink(navigate, target);
      }}
    >
      {label}
    </a>
  );
}

function splitInlineText(text: string): ReactNode {
  const links = artifactLinks.collectBare(text);
  if (links.length === 0) return text;
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const { target, href, start, end } of links) {
    if (start > cursor) nodes.push(text.slice(cursor, start));
    nodes.push(<ArtifactInlineLink key={`${start}:${href}`} target={target} label={null} />);
    cursor = end;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

/** Turns bare `t3-artifact://` addresses in Markdown text children into links. */
export function renderArtifactInlineChildren(children: ReactNode): ReactNode {
  return Children.map(children, (child) => {
    if (typeof child === "string") return splitInlineText(child);
    if (!isValidElement<{ children?: ReactNode; node?: { tagName?: string } }>(child)) {
      return child;
    }
    const tagName = typeof child.type === "string" ? child.type : child.props.node?.tagName;
    if (tagName === "code" || tagName === "a" || !("children" in child.props)) return child;
    return cloneElement(child, undefined, renderArtifactInlineChildren(child.props.children));
  });
}

/** An artifact link in the composer, drawn as one chip with its label. */
export function ComposerArtifactLinkChip({
  label,
  slug,
  inert = false,
  ...props
}: {
  readonly label: string;
  readonly slug: string;
  /** No tooltip or focus stop, for chips inside another control. */
  readonly inert?: boolean;
} & Omit<ComponentProps<typeof ContextChipShell>, "icon" | "label" | "tooltip" | "kind">) {
  const gt = useGT();
  return (
    <ContextChipShell
      {...props}
      kind="mention"
      icon={<LayersIcon aria-hidden className="size-[1em] shrink-0" />}
      label={label}
      tooltip={inert ? undefined : gt`Artifact ${{ name: slug }}`}
    />
  );
}
