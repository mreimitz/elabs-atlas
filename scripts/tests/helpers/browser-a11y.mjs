// Accessibility measures shared by the browser tests of the Design area and its reviews.
/** Every visible text's contrast with the ground under it, below AA (4.5:1; 3:1 large). */
export async function contrastProblems(
  page,
  rootSelector = "[data-design-area]",
) {
  return page.evaluate((selector) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const rgba = (color) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000";
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const over = (top, bottom) => {
      const a = top[3];
      return [0, 1, 2].map((i) => top[i] * a + bottom[i] * (1 - a)).concat(1);
    };
    const ground = (node) => {
      const layers = [];
      for (let n = node; n; n = n.parentElement) {
        const style = getComputedStyle(n);
        if (style.backgroundImage !== "none") return null; // a picture: not judged here
        const c = rgba(style.backgroundColor);
        if (c[3] > 0) layers.push(c);
        if (c[3] >= 1) break;
      }
      let result = [255, 255, 255, 1];
      for (const layer of layers.reverse()) result = over(layer, result);
      return result;
    };
    const lum = ([r, g, b]) => {
      const f = (v) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const ratio = (a, b) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    const problems = [];
    const walker = document.createTreeWalker(
      document.querySelector(selector) ?? document.body,
      NodeFilter.SHOW_TEXT,
    );
    const seen = new Set();
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      const node = t.parentElement;
      if (!node || seen.has(node) || !t.textContent.trim()) continue;
      seen.add(node);
      // Pictures of slides and pages draw a design's own colours, not the app's.
      if (
        node.closest(
          "[aria-hidden=true],svg,[data-stand-in],[data-slide],[data-page]",
        )
      )
        continue;
      const box = node.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if (box.bottom < 0 || box.top > innerHeight) continue;
      const style = getComputedStyle(node);
      if (style.visibility === "hidden" || Number(style.opacity) < 0.99)
        continue;
      const bg = ground(node);
      if (!bg) continue;
      const fg = over(rgba(style.color), bg);
      const size = parseFloat(style.fontSize);
      const bold = Number(style.fontWeight) >= 700;
      const large = size >= 24 || (bold && size >= 18.66);
      const value = ratio(fg, bg);
      if (value < (large ? 3 : 4.5))
        problems.push(
          `${t.textContent.trim().slice(0, 40)} ${value.toFixed(2)}`,
        );
    }
    return problems;
  }, rootSelector);
}

/** The focused control's ring: present, and 3:1 against the page around it. */
export async function focusRing(page, { inset = false } = {}) {
  return page.evaluate((insetCounts) => {
    const node = document.activeElement;
    const style = getComputedStyle(node);
    const outline =
      style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const rgb = (color) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    };
    const lum = ([r, g, b]) => {
      const f = (v) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    let bgColor = "rgb(255,255,255)";
    for (let n = node.parentElement; n; n = n.parentElement) {
      const c = getComputedStyle(n).backgroundColor;
      if (rgb(c) && !/rgba\(.*, 0\)$/.test(c) && c !== "transparent") {
        bgColor = c;
        break;
      }
    }
    // The indicator's layers: the outline, and each outset box-shadow with a spread (the
    // ring; the soft elevation shadows have none). `inset` also counts an inset ring, the brand
    // Tabs' indicator inside its strip. The ring counts when one layer stands 3:1
    // against the page it is drawn on.
    const COLOR =
      /(rgba?\([^)]*\)|oklch\([^)]*\)|oklab\([^)]*\)|lab\([^)]*\)|color\([^)]*\)|#[0-9a-f]+)/i;
    const layers = [];
    if (outline) layers.push(style.outlineColor);
    for (const layer of style.boxShadow.split(/,(?![^(]*\))/)) {
      const color = layer.match(COLOR)?.[0];
      const lengths = layer.replace(COLOR, "").match(/-?[\d.]+px/g) ?? [];
      if (
        color &&
        (insetCounts || !/inset/.test(layer)) &&
        parseFloat(lengths[3] ?? "0") > 0
      )
        layers.push(color);
    }
    const alpha = (color) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      return ctx.getImageData(0, 0, 1, 1).data[3];
    };
    const ratios = layers
      .filter((color) => alpha(color) === 255)
      .map((color) => {
        const [x, y] = [lum(rgb(color)), lum(rgb(bgColor))].sort(
          (a, b) => b - a,
        );
        return (x + 0.05) / (y + 0.05);
      });
    return {
      layers,
      page: bgColor,
      open: node.getAttribute("data-open"),
      visible: ratios.length > 0,
      contrast: Math.max(0, ...ratios),
    };
  }, inset);
}
