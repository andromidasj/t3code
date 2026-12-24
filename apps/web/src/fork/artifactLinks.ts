import { setComposerInlineTokenExtension } from "@t3tools/client-runtime/composer-editor/mentions";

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

// Parentheses too, or a Markdown link would end at the first `)` in a name.
const encodeSegment = (value: string) =>
  encodeURIComponent(value).replaceAll("(", "%28").replaceAll(")", "%29");

/** An artifact on every client: its machine, desk and name, as the page's address holds it. */
export const artifactKey = (ref: ArtifactRef) =>
  [ref.environmentId, ref.deskSlug, ref.slug].map(encodeSegment).join("/");

export function parseArtifactKey(key: string): ArtifactRef | null {
  const parts = key.split("/");
  if (parts.length !== 3) return null;
  try {
    const [environmentId = "", deskSlug = "", slug = ""] = parts.map(decodeURIComponent);
    return environmentId === "" || deskSlug === "" || slug === ""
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

const ARTIFACT_LINK = /(?<!!)\[([^[\]\n]{1,512})\]\((t3-artifact:\/\/[^\s)]+)\)/g;
const BARE_ARTIFACT_URI = /t3-artifact:\/\/[^\s<>()[\]"'`]+/g;
const TRAILING_URI_PUNCTUATION = /[.,;:!?]+$/;

export interface BareArtifactLinkMatch {
  readonly target: ArtifactLinkTarget;
  readonly href: string;
  readonly start: number;
  readonly end: number;
}

/** Bare `t3-artifact://` URIs in plain text, without the sentence's own punctuation after them. */
export function collectBareArtifactLinkUris(text: string): BareArtifactLinkMatch[] {
  if (!text.includes(ARTIFACT_LINK_PREFIX)) return [];
  return [...text.matchAll(BARE_ARTIFACT_URI)].flatMap((match) => {
    const href = match[0].replace(TRAILING_URI_PUNCTUATION, "");
    const target = parseArtifactLinkHref(href);
    return target === null
      ? []
      : [{ target, href, start: match.index, end: match.index + href.length }];
  });
}

/** The label and target of an artifact link as the composer stores it, or null for anything else. */
export function parseArtifactLinkSource(
  source: string,
): { readonly target: ArtifactLinkTarget; readonly label: string } | null {
  const match = /^\[([^[\]\n]*)\]\((t3-artifact:\/\/[^\s)]+)\)$/.exec(source);
  const target = match === null ? null : parseArtifactLinkHref(match[2] ?? "");
  return target === null ? null : { target, label: match?.[1]?.trim() || target.slug };
}

/** The composer's inline tokens with artifact links added; a link replaces anything it overlaps. */
function withArtifactLinkTokens<T extends { readonly start: number; readonly end: number }>(
  text: string,
  tokens: ReadonlyArray<T>,
) {
  if (!text.includes(ARTIFACT_LINK_PREFIX)) return tokens;
  const links = [...text.matchAll(ARTIFACT_LINK)].flatMap((match) =>
    parseArtifactLinkHref(match[2] ?? "") === null
      ? []
      : [
          {
            type: "mention" as const,
            value: match[2]!,
            source: match[0],
            start: match.index,
            end: match.index + match[0].length,
          },
        ],
  );
  if (links.length === 0) return tokens;
  return [
    ...tokens.filter((token) =>
      links.every((link) => token.end <= link.start || token.start >= link.end),
    ),
    ...links,
  ].sort((left, right) => left.start - right.start);
}

setComposerInlineTokenExtension("artifactLinks", withArtifactLinkTokens);
