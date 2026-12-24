import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { LayersIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { ContextChipShell } from "~/components/contextChipParts";

import {
  artifactKey,
  formatArtifactLinkHref,
  parseArtifactLinkHref,
  type ArtifactLinkTarget,
} from "./artifactLinks";
import { findArtifact, useKnownArtifacts } from "./artifactsData";
import { openArtifactLink } from "./artifactsView";
import { useForkSettings } from "./forkSettings";

/** An artifact link in a sentence: its label, or for a bare address the title and version it names. */
export function ArtifactInlineLink(props: {
  readonly target: ArtifactLinkTarget;
  readonly label: string | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { boardEnabled } = useForkSettings();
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
  if (!boardEnabled) return <span>{label}</span>;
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
