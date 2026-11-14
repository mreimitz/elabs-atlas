// The story studio's change message, read every animation frame from the press of an Undo on (the
// map, groups browser suites; critic r9). `lastShown` is the last frame it stood at 5% or more:
// fainter, nobody reads it and the map is all that speaks.
export async function watchMessageGo(page, press, words) {
  const ms = await page.evaluate(() =>
    parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        "--duration-base",
      ),
    ),
  );
  await page.evaluate((words) => {
    const seen = (window.messageGo = []);
    let from = null;
    const start = () => {
      from ??= performance.now();
    };
    for (const kind of ["click", "keydown"])
      document.addEventListener(kind, start, { capture: true, once: true });
    const read = () => {
      if (from !== null) {
        const el = [...document.querySelectorAll("[data-sonner-toast]")].find(
          (toast) => toast.textContent.includes(words),
        );
        seen.push({
          t: performance.now() - from,
          opacity: el ? Number(getComputedStyle(el).opacity) : 0,
        });
        if (performance.now() - from > 600) return;
      }
      requestAnimationFrame(read);
    };
    requestAnimationFrame(read);
  }, words);
  await press();
  await page.waitForTimeout(700);
  const samples = await page.evaluate(() => window.messageGo);
  const shown = samples.filter((s) => s.opacity >= 0.05);
  return {
    ms,
    lastShown: shown.at(-1)?.t ?? 0,
    frames: samples.length,
    line: samples
      .slice(0, 16)
      .map((s) => `${Math.round(s.t)}:${s.opacity.toFixed(2)}`)
      .join(" "),
  };
}
