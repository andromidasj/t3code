// Beyond encodeURIComponent: a Markdown link would end at the first `)`, and a bare address at `'`.
export const encodeLinkSegment = (value: string) =>
  encodeURIComponent(value).replaceAll("(", "%28").replaceAll(")", "%29").replaceAll("'", "%27");

const TRAILING_URI_PUNCTUATION = /[.,;:!?]+$/;

export interface BareLinkMatch<T> {
  readonly target: T;
  readonly href: string;
  readonly start: number;
  readonly end: number;
}

/** A link in composer text, shaped like the composer's file mention tokens. */
export interface LinkToken {
  readonly type: "mention";
  /** The link's href; the label stays in `source`. */
  readonly value: string;
  readonly source: string;
  readonly start: number;
  readonly end: number;
}

/** Finds the links of one `t3-…://` prefix in text: bare, or as Markdown the composer stores. */
export function linkScheme<T>(prefix: string, parseHref: (href: string) => T | null) {
  const markdown = new RegExp(`(?<!!)\\[([^[\\]\\n]{1,512})\\]\\((${prefix}[^\\s)]+)\\)`, "g");
  const bare = new RegExp(`${prefix}[^\\s<>()[\\]"'\`]+`, "g");
  const whole = new RegExp(`^\\[([^[\\]\\n]*)\\]\\((${prefix}[^\\s)]+)\\)$`);
  return {
    /** Bare addresses in plain text, without the sentence's own punctuation after them. */
    collectBare(text: string): BareLinkMatch<T>[] {
      if (!text.includes(prefix)) return [];
      return [...text.matchAll(bare)].flatMap((match) => {
        const href = match[0].replace(TRAILING_URI_PUNCTUATION, "");
        const target = parseHref(href);
        return target === null
          ? []
          : [{ target, href, start: match.index, end: match.index + href.length }];
      });
    },
    collectTokens(text: string): LinkToken[] {
      if (!text.includes(prefix)) return [];
      return [...text.matchAll(markdown)].flatMap((match) => {
        const href = match[2] ?? "";
        return parseHref(href) === null
          ? []
          : [
              {
                type: "mention" as const,
                value: href,
                source: match[0],
                start: match.index,
                end: match.index + match[0].length,
              },
            ];
      });
    },
    /** The label and target of a link as the composer stores it, or null for anything else. */
    parseSource(source: string): { readonly target: T; readonly label: string } | null {
      const match = whole.exec(source);
      const target = match === null ? null : parseHref(match[2] ?? "");
      return target === null ? null : { target, label: match?.[1]?.trim() ?? "" };
    },
  };
}
