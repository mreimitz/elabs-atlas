import { useLayoutEffect, type RefObject } from "react";

/** Keep the playback row between the two bottom controls. Only the reading panel
 * and a crowding open legend may rise; playback never changes its baseline. */
export function useStoryRoom(
  surface: RefObject<HTMLDivElement | null>,
  visible: boolean,
) {
  useLayoutEffect(() => {
    const element = surface.current;
    const host =
      element?.closest<HTMLElement>("[data-lens-chrome]") ??
      element?.closest<HTMLElement>(".react-flow");
    if (!element || !host || !visible) return;
    const observed = new Set<HTMLElement>();
    const measure = () => {
      const box = host.getBoundingClientRect();
      if (!box.width) return;
      const rem =
        parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const ownPanel = element.closest(".react-flow__panel");
      const panels = [
        ...host.querySelectorAll<HTMLElement>(
          '.react-flow__panel.bottom,[data-slot="diagram-title"][data-mode="documentation"],[data-slot="zoom-controls"]',
        ),
      ].filter((panel) => panel !== ownPanel);
      for (const previous of observed) {
        if (!panels.includes(previous)) {
          observer.unobserve(previous);
          observed.delete(previous);
        }
      }
      for (const panel of panels) {
        if (!observed.has(panel)) {
          observed.add(panel);
          observer.observe(panel);
        }
      }
      const rect = (selector: string) => {
        const node = host.querySelector<HTMLElement>(selector);
        const bounds = node?.getBoundingClientRect();
        return bounds?.width && bounds.height ? bounds : undefined;
      };
      // The legend opens upward as one panel, so its whole width sits on this row.
      const legend = rect('[data-slot="diagram-legend"]');
      const zoom = rect('[data-slot="zoom-controls"]');
      const right = Math.min(box.right - rem, zoom ? zoom.left - 8 : Infinity);
      // Unless an open or widened legend leaves playback too little room: then it
      // steps up a row and playback keeps the whole row.
      const lifted = Boolean(
        legend &&
        rect(
          '[data-slot="diagram-legend"]:is([data-open],[data-reading-width])',
        ) &&
        right - (legend.right + 8) < 10 * rem,
      );
      const lift = lifted
        ? `${Math.round(element.getBoundingClientRect().height) + 8}px`
        : "";
      if (host.style.getPropertyValue("--story-legend-lift") !== lift) {
        host.style.setProperty("--story-legend-lift", lift);
        // A move resizes nothing, so this marker tells the title block and the story
        // camera to measure the legend again.
        host.toggleAttribute("data-story-legend-lift", lifted);
      }
      const left = Math.max(
        box.left + rem,
        legend && !lifted ? legend.right + 8 : -Infinity,
      );
      const width = Math.max(0, Math.min(32 * rem, right - left));
      const center = (left + right) / 2;
      // Reserve the complete panels for the caption, but only their bottom row for
      // playback. Narrow captions can rise above a legend without moving controls.
      let captionLeft = box.left + rem;
      let captionRight = box.right - rem;
      const sides = panels
        .filter(
          (panel) =>
            panel.classList.contains("left") ||
            panel.classList.contains("right") ||
            panel.dataset.slot === "diagram-title",
        )
        .map((panel) => ({ panel, rect: panel.getBoundingClientRect() }))
        .filter(({ rect }) => rect.width && rect.height);
      for (const { panel, rect: bounds } of sides) {
        if (bounds.height <= 40) continue;
        if (
          panel.classList.contains("left") ||
          panel.dataset.slot === "diagram-title"
        )
          captionLeft = Math.max(captionLeft, bounds.right + 8);
        if (panel.classList.contains("right"))
          captionRight = Math.min(captionRight, bounds.left - 8);
      }
      let captionLift = 0;
      if (captionRight - captionLeft < 240) {
        captionLeft = box.left + rem;
        captionRight = box.right - rem;
        for (const { panel, rect: bounds } of sides) {
          if (panel.dataset.slot === "diagram-title") continue;
          captionLift = Math.max(
            captionLift,
            box.bottom - bounds.top - 40 - rem,
          );
        }
      }
      const captionWidth = Math.max(
        0,
        Math.min(32 * rem, captionRight - captionLeft),
      );
      const captionCenter = Math.max(
        captionLeft + captionWidth / 2,
        Math.min(center, captionRight - captionWidth / 2),
      );
      const set = (name: string, value: number) => {
        const rounded = `${Math.round(value * 100) / 100}px`;
        if (element.style.getPropertyValue(name) !== rounded)
          element.style.setProperty(name, rounded);
      };
      set("--story-shift", center - (box.left + box.width / 2));
      set("--story-room", width);
      set("--story-caption-room", captionWidth);
      set("--story-caption-shift", captionCenter - center);
      set("--story-caption-lift", Math.max(0, captionLift));
      element.dataset.compact = String(width < 300);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    observer.observe(element);
    const membership = new MutationObserver(measure);
    membership.observe(host, { childList: true, subtree: true });
    measure();
    return () => {
      observer.disconnect();
      membership.disconnect();
      host.style.removeProperty("--story-legend-lift");
      host.removeAttribute("data-story-legend-lift");
    };
  }, [surface, visible]);
}
