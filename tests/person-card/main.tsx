/**
 * DG-665 test harness: faces that are buttons (`PersonButton`) on a static page, served by a
 * throwaway Vite server (scripts/tests/person-card-browser.mjs). `?theme=light|dark`. The page
 * counts what the row around a face hears, and what the card's actions were asked.
 */
import { harnessTheme } from "../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../src/index.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { GitCompare, Reply, UserCog } from "lucide-react";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@elabs-ai/components-ui";
import { personInk } from "../../src/comments/marks/ink";
import { PersonButton } from "../../src/managed/person-card";
import { trackOverlayInput } from "../../src/shell/layer-stack";
import {
  appThemes as packThemes,
  installSchemeMarker,
} from "../../src/themes/app-theme";

const theme = harnessTheme(new URLSearchParams(location.search).get("theme"));
document.documentElement.dataset.theme = theme;
installSchemeMarker();
trackOverlayInput();

const id = (n: number) =>
  `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const person = (n: number, name: string) => ({ subjectId: id(n), name });

function Page() {
  const [heard, setHeard] = useState(0);
  const [asked, setAsked] = useState("");
  useEffect(() => {
    document.documentElement.dataset.harness = "ready";
  }, []);
  const actions = [
    { label: "Reply", icon: <Reply />, onSelect: () => setAsked("Reply") },
    {
      label: "Compare",
      icon: <GitCompare />,
      onSelect: () => setAsked("Compare"),
    },
    {
      label: "Change role",
      icon: <UserCog />,
      onSelect: () => setAsked("Change role"),
    },
  ];
  return (
    <main className="h-dvh p-6">
      <output data-heard="">{heard}</output>
      <output data-asked="">{asked}</output>
      {/* The first person's ink, for the card's outline to be held against. */}
      <i data-ink="" style={{ color: personInk(id(1)) }} />
      <button type="button" data-before="">
        Before
      </button>
      {/* The row around the face has a click and keys of its own. */}
      <div
        data-row=""
        className="mt-6 flex w-fit items-center gap-3"
        onClick={() => setHeard((n) => n + 1)}
        onKeyDown={() => setHeard((n) => n + 1)}
      >
        <span data-at="actions">
          <PersonButton
            person={person(1, "Mara Lindqvist")}
            state="editing"
            place="comment"
            line="Wrote this 2 hours ago"
            actions={actions}
          />
        </span>
        <span data-at="plain">
          <PersonButton
            person={person(2, "Tomas Okafor")}
            size="xs"
            place="owner"
            line="Owner of this folder"
          />
        </span>
      </div>
      <div
        data-at="many"
        className="mt-40 flex w-96 max-w-full flex-wrap gap-1"
      >
        {Array.from({ length: 60 }, (_, n) => (
          <PersonButton
            key={n}
            person={person(100 + n, `Person ${n}`)}
            place="other"
            line="Has access"
          />
        ))}
      </div>
      <div className="mt-6">
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="secondary">Open dialog</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Who may open this</DialogTitle>
              <DialogDescription>People with access</DialogDescription>
            </DialogHeader>
            <div className="flex items-center gap-3">
              <input aria-label="Name" className="w-32" />
              <span data-at="dialog">
                <PersonButton
                  person={person(3, "Ines Carvalho")}
                  size="md"
                  place="access"
                  line="Editor, through Platform"
                  actions={actions}
                />
              </span>
            </div>
          </DialogContent>
        </Dialog>
      </div>
      <span data-at="right" className="fixed top-24 right-3">
        <PersonButton
          person={person(4, "Maria-Alexandra von Hohenberg-Lindqvist")}
          place="history"
          line="Saved this version yesterday at 14:05"
          actions={actions}
        />
      </span>
      <span data-at="bottom" className="fixed bottom-3 left-1/2">
        <PersonButton
          person={person(5, "Ravi Menon")}
          place="comment"
          line="Wrote this on Monday"
          actions={actions}
        />
      </span>
      <span data-at="corner" className="fixed right-2 bottom-2">
        <PersonButton
          person={person(6, "Jo Park")}
          size="2xs"
          place="comment"
          line="Wrote this just now"
          actions={actions}
        />
      </span>
      <div
        data-scroll=""
        className="fixed top-48 left-1/2 h-24 w-40 overflow-auto"
      >
        <div className="h-96 pt-6">
          <span data-at="scroll">
            <PersonButton
              person={person(7, "Lena Sato")}
              place="comment"
              line="Wrote this last week"
              actions={actions}
            />
          </span>
        </div>
      </div>
    </main>
  );
}

createRoot(document.getElementById("app")!).render(
  <StrictMode>
    <ThemeProvider
      themes={packThemes}
      defaultTheme={theme}
      storageKey="atlas-person-card-test-theme"
    >
      <Page />
    </ThemeProvider>
  </StrictMode>,
);
