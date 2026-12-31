import type { Element as HastElement } from "hast";
import { setComposerInlineTokenExtension } from "@t3tools/client-runtime/composer-editor/mentions";

import { encodeLinkSegment, linkScheme } from "./linkScheme";

/**
 * `[title](t3-artifact://<environment>/<desk>/<slug>/<n>)`: one version of an artifact, or its
 * latest without `<n>`. Bots write it in threads and asks, and Copy link gives it.
 */
const ARTIFACT_LINK_PREFIX = "t3-artifact://";

export interface ArtifactRef {
  readonly environmentId: string;
  readonly deskSlug: string;
  readonly slug: string;
}

export interface ArtifactLinkTarget extends ArtifactRef {
  /** Null for the latest. */
  readonly version: number | null;
}

/** An artifact on every client: its machine, desk and name, as the page's address holds it. */
export const artifactKey = (ref: ArtifactRef) =>
  [ref.environmentId, ref.deskSlug, ref.slug].map(encodeLinkSegment).join("/");

export function parseArtifactKey(key: string): ArtifactRef | null {
  const parts = key.split("/");
  if (parts.length !== 3) return null;
  try {
    const [environmentId = "", deskSlug = "", slug = ""] = parts.map(decodeURIComponent);
    return environmentId === "" ||
      environmentId !== environmentId.trim() ||
      deskSlug === "" ||
      slug === ""
      ? null
      : { environmentId, deskSlug, slug };
  } catch {
    return null;
  }
}

export const formatArtifactLinkHref = (target: ArtifactLinkTarget) =>
  ARTIFACT_LINK_PREFIX +
  artifactKey(target) +
  (target.version === null ? "" : `/${target.version}`);

export function parseArtifactLinkHref(href: string): ArtifactLinkTarget | null {
  if (!href.startsWith(ARTIFACT_LINK_PREFIX)) return null;
  const parts = href.slice(ARTIFACT_LINK_PREFIX.length).split("/");
  const ref = parseArtifactKey(parts.slice(0, 3).join("/"));
  if (ref === null || parts.length > 4) return null;
  if (parts.length === 3) return { ...ref, version: null };
  const version = /^[1-9]\d{0,8}$/.test(parts[3]!) ? Number(parts[3]) : null;
  return version === null ? null : { ...ref, version };
}

const linkLabel = (title: string) =>
  title
    .replace(/[[\]\\\r\n]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** A Markdown link to a version, labeled with its artifact's title and number. */
export const formatArtifactLink = (
  target: ArtifactLinkTarget & { readonly version: number },
  title: string,
) => `[${linkLabel(title) || target.slug} v${target.version}](${formatArtifactLinkHref(target)})`;

export const artifactLinks = linkScheme(ARTIFACT_LINK_PREFIX, parseArtifactLinkHref);

/** The label and target of an artifact link as the composer stores it, or null for anything else. */
export function parseArtifactLinkSource(source: string) {
  const link = artifactLinks.parseSource(source);
  return link === null ? null : { ...link, label: link.label || link.target.slug };
}

/** True when a HAST block holds a bare artifact address outside links and code spans. */
export function hastTextHasArtifactLink(node: HastElement): boolean {
  return node.children.some((child) =>
    child.type === "text"
      ? artifactLinks.collectBare(child.value).length > 0
      : child.type === "element" &&
        child.tagName !== "code" &&
        child.tagName !== "a" &&
        hastTextHasArtifactLink(child),
  );
}

// The composer's inline tokens with artifact links added; a link replaces anything it overlaps.
setComposerInlineTokenExtension((text, tokens) => {
  const links = artifactLinks.collectTokens(text);
  if (links.length === 0) return tokens;
  return [
    ...tokens.filter((token) =>
      links.every((link) => token.end <= link.start || token.start >= link.end),
    ),
    ...links,
  ].sort((left, right) => left.start - right.start);
});
