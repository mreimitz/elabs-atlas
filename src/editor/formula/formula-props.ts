import type {
  EvaluateSample,
  FormulaContext,
  FormulaLanguageService,
} from "./formula-service";

export interface FormulaEditorProps {
  /** The stored formula (names as keys). The editor shows labels and emits keys. */
  value: string;
  /** Enter, with no problem left: the stored formula. */
  onSave: (stored: string) => void;
  /** Each change of the text as shown (labels in braces), for a host that applies it on leaving. */
  onTextChange?: (text: string) => void;
  /** Escape with no list open. Omit it when the card around the editor closes itself on Escape. */
  onCancel?: () => void;
  context: FormulaContext;
  service: FormulaLanguageService;
  /** The live result for the sample, supplied by the host. */
  evaluateSample?: EvaluateSample;
  /** "Agree on one customer number" in "Agree on one customer number: Soon". */
  sampleLabel?: string;
  /** Accessible name of the field. */
  ariaLabel?: string;
  placeholder?: string;
  autoFocus?: boolean;
  id?: string;
}
