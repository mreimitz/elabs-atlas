/**
 * DG-250: `:::faq`, questions and answers (RS-20 contract §1). Every heading inside the block opens
 * one question; what follows it, up to the next heading, is its answer
 * (`document-embeds-extension.tsx` groups them). `style=accordion` (the default) is the brand-ui
 * `Accordion` with one answer open at a time; `style=list` shows every question with its answer,
 * in two columns with `columns=2`. On paper every style is the list.
 *
 * A question keeps its heading id: the page opened at that section (`OpenSectionContext`, the
 * address `&section=<id>`) opens its answer, and the question carries its heading's line
 * (`data-heading-line`) so the page scrolls to it as it does to any heading.
 */
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  ProseHeading,
} from "@elabs-ai/components-ui";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { useFigureDisplay } from "../figures/figure-display";

/** The heading id the page is opened at (its `section=` address), or null. */
export const OpenSectionContext = createContext<string | null>(null);

const ListContext = createContext(false);

export interface FaqQuestion {
  /** The question's key: its heading id, or `question-<n>` when it has none. */
  key: string;
  /** The heading level as written (1 to 6). */
  depth: number;
  /** The heading's first line in the text (1-based). */
  line?: number;
}

/** The written `style` and `columns` as the block draws them. */
export function faqLayout(attributes: Record<string, string>) {
  return {
    style: attributes.style === "list" ? "list" : "accordion",
    columns: attributes.columns === "2" ? 2 : 1,
  } as const;
}

export function FaqBlock({
  attributes,
  keys,
  children,
}: {
  attributes: Record<string, string>;
  /** Each question's key, in order. */
  keys: readonly string[];
  children: ReactNode;
}) {
  const { paper } = useFigureDisplay();
  const section = useContext(OpenSectionContext);
  const { style, columns } = faqLayout(attributes);
  const list = paper || style === "list";
  const named = section !== null && keys.includes(section) ? section : null;
  const [open, setOpen] = useState(named ?? "");
  useEffect(() => {
    if (named !== null) setOpen(named);
  }, [named]);
  // No question: the text is shown as written (the grammar's warning says so).
  if (keys.length === 0)
    return (
      <section data-slot="atlas-faq" data-style="plain" className="min-w-0">
        {children}
      </section>
    );
  return (
    <section
      data-slot="atlas-faq"
      data-style={list ? "list" : "accordion"}
      data-columns={list ? columns : undefined}
      data-paper={paper ? "" : undefined}
      className="atlas-faq my-6 min-w-0 border-t border-border-strong"
    >
      <ListContext.Provider value={list}>
        {list ? (
          <div className="atlas-faq__list">{children}</div>
        ) : (
          <Accordion
            type="single"
            collapsible
            value={open}
            onValueChange={setOpen}
          >
            {children}
          </Accordion>
        )}
      </ListContext.Provider>
    </section>
  );
}

/** One question (`question`, the heading's words) and its answer (`children`). */
export function FaqItem({
  item,
  question,
  children,
}: {
  item: FaqQuestion;
  question: ReactNode;
  children: ReactNode;
}) {
  const list = useContext(ListContext);
  // The renderer draws a Markdown heading two levels down (`#` is an h3).
  const level = Math.min(6, item.depth + 2) as 3 | 4 | 5 | 6;
  if (list)
    return (
      <div
        data-slot="atlas-faq-item"
        className="atlas-faq__item break-inside-avoid border-b border-border py-4"
      >
        <ProseHeading
          level={level}
          data-heading-line={item.line}
          className="atlas-faq__question m-0"
        >
          <span aria-hidden="true" className="atlas-faq__mark">
            Q
          </span>
          <span>{question}</span>
        </ProseHeading>
        <div className="atlas-faq__answer">
          <span aria-hidden="true" className="atlas-faq__mark">
            A
          </span>
          <div className="min-w-0">{children}</div>
        </div>
      </div>
    );
  return (
    <AccordionItem
      value={item.key}
      data-slot="atlas-faq-item"
      className="atlas-faq__item"
    >
      <AccordionTrigger
        headingLevel={level}
        data-heading-line={item.line}
        className="atlas-faq__question"
      >
        {question}
      </AccordionTrigger>
      <AccordionContent className="atlas-faq__answer">
        {children}
      </AccordionContent>
    </AccordionItem>
  );
}
