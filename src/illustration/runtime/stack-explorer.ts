/** Open a layered illustration without changing its saved geometry or document. */
export function stackExplorer(svg: SVGSVGElement) {
  const discover = () => {
    const groups = Array.from(
      svg.querySelectorAll<SVGGElement>('[data-role="group"]'),
    );
    return groups.flatMap((group) => {
      const children = Array.from(group.children).filter((el) =>
        el.hasAttribute("data-part"),
      );
      if (
        children.length < 2 ||
        !children.every(
          (el) =>
            el.getAttribute("data-role") === "slab" &&
            el.getAttribute("data-axis") === "z",
        )
      )
        return [];
      const layers = children as SVGGElement[];
      // Measure the plate, not the upright props or its external labels.
      const surfaces = layers.map((layer) => {
        const faces = Array.from(layer.children).filter(
          (el) =>
            !el.hasAttribute("data-part") && el.tagName !== "foreignObject",
        ) as SVGGraphicsElement[];
        const bounds = faces
          .filter((face) => typeof face.getBBox === "function")
          .map((face) => face.getBBox());
        if (!bounds.length) return null;
        const y = Math.min(...bounds.map((box) => box.y));
        return {
          y,
          height: Math.max(...bounds.map((box) => box.y + box.height)) - y,
        };
      });
      const first = surfaces[0];
      const second = surfaces[1];
      const opening =
        first && second
          ? Math.max(48, first.height - Math.abs(second.y - first.y) - 56)
          : 144;
      return [{ group, layers, opening }];
    });
  };
  let stacks = discover();
  const current = () => {
    if (stacks.some(({ group }) => !svg.contains(group)) || !stacks.length)
      stacks = discover();
    return stacks;
  };
  const layerOf = (part: Element | null) => {
    if (!part) return null;
    for (const stack of current()) {
      const layer = stack.layers.find((el) => el === part || el.contains(part));
      if (layer) return layer;
    }
    return null;
  };
  return {
    layerOf,
    isStop(part: Element) {
      if (current().some((stack) => stack.group === part)) return false;
      const layer = layerOf(part);
      return !layer || layer === part;
    },
    update(active: readonly Element[]) {
      for (const { layers, opening } of current()) {
        const selected = active
          .map(layerOf)
          .find((el) => el && layers.includes(el));
        const at = selected ? layers.indexOf(selected) : layers.length - 1;
        layers.forEach((layer, i) => {
          layer.toggleAttribute("data-stack-active", i === at);
          layer.toggleAttribute("data-stack-muted", at >= 0 && i !== at);
          layer.toggleAttribute("data-stack-open", at >= 0);
          layer.style.setProperty(
            "--stack-offset",
            `${at >= 0 && i > at ? -opening : 0}px`,
          );
        });
      }
    },
    dispose() {
      for (const { layers } of current())
        for (const layer of layers) {
          for (const name of [
            "data-stack-active",
            "data-stack-muted",
            "data-stack-open",
          ])
            layer.removeAttribute(name);
          layer.style.removeProperty("--stack-offset");
        }
    },
  };
}
