/**
 * DG-489 step 4: Home's search field, in the hero's description place (build specification
 * section 6). DG-482 has not landed, so the field opens today's ⌘K palette the way the sidebar's
 * field does (`shell/workspace-search.tsx`): a typed or pasted character opens the palette with
 * it, a click, Enter or ArrowDown opens it empty, and the field itself stays empty.
 */
import { useId } from "react";
import { Search } from "lucide-react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Kbd,
} from "@elabs-ai/components-ui";
import { openPalette, shortcutText } from "../../shell/keymap";
import { productName } from "../../pack/wording";
import { HOME_PAGE_LABELS } from "./page-model";

export function HomeSearch() {
  const inputId = useId();
  return (
    <div role="search" data-slot="home-search" className="w-full max-w-xl">
      <label htmlFor={inputId} className="sr-only">
        {HOME_PAGE_LABELS.searchLabel(productName)}
      </label>
      <InputGroup className="bg-card">
        <InputGroupAddon>
          <Search aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          id={inputId}
          type="text"
          autoComplete="off"
          spellCheck={false}
          value=""
          aria-haspopup="dialog"
          placeholder={HOME_PAGE_LABELS.searchPlaceholder}
          onChange={(event) => openPalette(event.currentTarget.value)}
          onClick={() => openPalette()}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== "ArrowDown") return;
            event.preventDefault();
            openPalette();
          }}
        />
        <InputGroupAddon align="inline-end" aria-hidden="true">
          <Kbd>{shortcutText(["Mod", "K"])}</Kbd>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}
