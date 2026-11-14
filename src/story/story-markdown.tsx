import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { Text, cn, type TextVariant } from "@elabs-ai/components-ui";
import { isLayerLink, SurfaceLink } from "../interaction/surface-link";

/** Captions use a deliberately small prose dialect: paragraphs, emphasis, inline code and
 * links. The full editor preview has media/HTML renderers; captions must never fetch media.
 * Every unmatched character stays a React text node, including raw HTML and image syntax. */
function inline(text: string): ReactNode[] {
  const pattern =
    /\\([\\`*_[\]!])|`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|_([^_\n]+)_|!?\[([^\]\n]+)\]\(([^\s)]+)\)/g;
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    const at = match.index!;
    parts.push(text.slice(cursor, at));
    const [token, escaped, code, strong, bold, emphasis, italic, label, url] =
      match;
    if (escaped) parts.push(escaped);
    else if (code)
      parts.push(
        <code key={at} className="font-mono">
          {code}
        </code>,
      );
    else if (strong || bold)
      parts.push(<strong key={at}>{strong ?? bold}</strong>);
    else if (emphasis || italic)
      parts.push(<em key={at}>{emphasis ?? italic}</em>);
    else if (
      !token.startsWith("!") &&
      url &&
      // DG-283: an Atlas hash route (`#m/doc/…`) is a link in Atlas too; an in-page anchor and
      // every hash in the published view stay text, as before.
      (/^(https?:\/\/|mailto:)/i.test(url) || isLayerLink(url)) &&
      !Array.from(url).some(
        (character) =>
          character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127,
      )
    ) {
      parts.push(
        <SurfaceLink key={at} href={url}>
          {label}
        </SurfaceLink>,
      );
    } else parts.push(token);
    cursor = at + token.length;
  }
  parts.push(text.slice(cursor));
  return parts;
}
export interface StoryMarkdownProps extends HTMLAttributes<HTMLDivElement> {
  text: string;
  /** Presenter talk tracks use lead text; captions keep the compact default. */
  textVariant?: TextVariant;
  /** Optional semantic typography for the individual paragraphs. */
  paragraphClassName?: string;
}
export const StoryMarkdown = forwardRef<HTMLDivElement, StoryMarkdownProps>(
  function StoryMarkdown(
    { text, textVariant = "meta", paragraphClassName, className, ...props },
    ref,
  ) {
    const occurrences = new Map<string, number>();
    const paragraphs = text
      .trim()
      .split(/\n\s*\n/)
      .map((paragraph) => {
        const occurrence = occurrences.get(paragraph) ?? 0;
        occurrences.set(paragraph, occurrence + 1);
        return { paragraph, id: `${paragraph}:${occurrence}` };
      });
    return (
      <div
        ref={ref}
        data-slot="story-markdown"
        className={cn("flex flex-col gap-2", className)}
        {...props}
      >
        {paragraphs.map(({ paragraph, id }) => (
          <Text
            key={id}
            variant={textVariant}
            className={cn(
              "whitespace-pre-line break-words",
              paragraphClassName,
            )}
          >
            {inline(paragraph)}
          </Text>
        ))}
      </div>
    );
  },
);
