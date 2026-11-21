import { createContext } from "react";

/**
 * DG-376 (RS-33 D8): the form the Web presentation gives the band it wraps. The Web layout
 * extension provides `"tinted"` around a band carrying the `long` mark; everywhere else (the
 * Pages view, the PDF, the visual editor) there is no provider and a band draws as written.
 */
export type WebBandForm = "band" | "tinted";

export const WebBandFormContext = createContext<WebBandForm>("band");
