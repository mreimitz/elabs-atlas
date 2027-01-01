// DG-610: stands in for Monaco's diff view, which cannot run under jsdom: it never lets a test
// file end. It writes both texts into the page, so a test can read what would be compared.
import { createElement } from "react";

export const DiffEditor = ({ original, modified, ariaLabel }) =>
  createElement(
    "pre",
    { "data-slot": "diff-stub", "aria-label": ariaLabel },
    `${original}${modified}`,
  );
