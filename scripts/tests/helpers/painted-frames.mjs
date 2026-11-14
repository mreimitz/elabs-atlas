// What a browser test sees reach the screen: the compositor's frames over the DevTools screencast,
// not a computed style that could read fine over an empty paint. The screencast may skip a frame
// on a loaded machine, never invent one, so a blank frame it shows is real, and a test that needs
// the claim "never blank" repeats the action and reads the DOM frame by frame as well.

/**
 * Runs `act` with the screencast on and returns the base64 PNG of each frame painted meanwhile.
 * @param {import("@playwright/test").BrowserContext} context
 * @param {import("@playwright/test").Page} page
 * @param {() => Promise<void>} act
 * @returns {Promise<string[]>}
 */
export async function paintedFrames(context, page, act) {
  const cdp = await context.newCDPSession(page);
  const frames = [];
  cdp.on("Page.screencastFrame", (frame) => {
    frames.push(frame.data);
    cdp
      .send("Page.screencastFrameAck", { sessionId: frame.sessionId })
      .catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
  await act();
  await cdp.send("Page.stopScreencast");
  await cdp.detach();
  return frames;
}

/**
 * The luminance spread (standard deviation, 0 to 255) of `rect` in each frame: a card with its
 * contents has some, the same card empty has next to none, whatever its theme.
 * @param {import("@playwright/test").BrowserContext} context
 * @param {string[]} frames
 * @param {{ x: number, y: number, width: number, height: number }} rect
 * @returns {Promise<number[]>}
 */
export async function detailOf(context, frames, rect) {
  const reader = await context.newPage();
  const details = await reader.evaluate(
    async ({ frames, rect }) => {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const out = [];
      for (const frame of frames) {
        const image = new Image();
        image.src = `data:image/png;base64,${frame}`;
        await image.decode();
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        ctx.drawImage(image, 0, 0);
        const { data } = ctx.getImageData(
          rect.x,
          rect.y,
          rect.width,
          rect.height,
        );
        let sum = 0;
        let squares = 0;
        for (let at = 0; at < data.length; at += 4) {
          const l =
            0.2126 * data[at] + 0.7152 * data[at + 1] + 0.0722 * data[at + 2];
          sum += l;
          squares += l * l;
        }
        const n = data.length / 4;
        out.push(Math.sqrt(Math.max(0, squares / n - (sum / n) ** 2)));
      }
      return out;
    },
    { frames, rect },
  );
  await reader.close();
  return details;
}

/**
 * How far each frame stands from one of them, in each named rect: the mean difference in
 * luminance per pixel, 0 to 255, where 0 is the same picture there.
 * @param {import("@playwright/test").BrowserContext} context
 * @param {string[]} frames
 * @param {number} from the index of the frame to compare with
 * @param {Record<string, { x: number, y: number, width: number, height: number }>} rects
 * @returns {Promise<Record<string, number>[]>}
 */
export async function differenceFrom(context, frames, from, rects) {
  const reader = await context.newPage();
  const out = await reader.evaluate(
    async ({ frames, from, rects }) => {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const read = async (frame) => {
        const image = new Image();
        image.src = `data:image/png;base64,${frame}`;
        await image.decode();
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        ctx.drawImage(image, 0, 0);
        return Object.fromEntries(
          Object.entries(rects).map(([name, r]) => [
            name,
            ctx.getImageData(r.x, r.y, r.width, r.height).data,
          ]),
        );
      };
      const luminance = (d, at) =>
        0.2126 * d[at] + 0.7152 * d[at + 1] + 0.0722 * d[at + 2];
      const base = await read(frames[from]);
      const results = [];
      for (const frame of frames) {
        const now = await read(frame);
        results.push(
          Object.fromEntries(
            Object.keys(rects).map((name) => {
              const a = now[name];
              const b = base[name];
              let sum = 0;
              for (let at = 0; at < a.length; at += 4)
                sum += Math.abs(luminance(a, at) - luminance(b, at));
              return [name, sum / (a.length / 4)];
            }),
          ),
        );
      }
      return results;
    },
    { frames, from, rects },
  );
  await reader.close();
  return out;
}
