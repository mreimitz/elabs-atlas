/**
 * DG-376 (RS-33 decision D8): how the Web presentation draws a band. A band is a short accent;
 * one over `BAND_WORDS` words is drawn as a tinted section on the text track (DG-568: no block of
 * a document takes the wide track), with body-colour text. The opening band (it holds the document's lead) and a band that opens with a heading
 * keep the band form. The author's `band` is unchanged and prints as before (`PRINT_FORMS`);
 * only the Web view reads this. Cases: `tests/fixtures/document-reader/bands/band-form.cases.json`.
 */

/** A band of more words than this is a tinted section. */
export const BAND_WORDS = 120;

export interface BandFacts {
  /** Words in the band's body. */
  words: number;
  /** The band opens with a heading (a closing band, a chapter opener). */
  opener?: boolean;
  /** The band is the opening band of the document, holding its lead. */
  heroDek?: boolean;
}

export interface BandForm {
  form: "band" | "tinted";
  track: "full" | "body";
}

export function bandForm({
  words,
  opener = false,
  heroDek = false,
}: BandFacts): BandForm {
  if (opener || heroDek) return { form: "band", track: "full" };
  return words > BAND_WORDS
    ? { form: "tinted", track: "body" }
    : { form: "band", track: "full" };
}
