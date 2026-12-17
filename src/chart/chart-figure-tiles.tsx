/**
 * DG-557: the key-figure form, one tile per row: the row's name, its figure in large type and,
 * with a second value, how far the figure is from it. The model writes every text (`figureTiles`
 * in chart-sheet-model.mjs). Free of the chart package.
 */
import type { FigureTile } from "./chart-sheet-model.mjs";
import { SHEET_INK } from "./chart-sheet-shared";

/** The sign in front of the text says the same, so no reader needs the colour. */
const CHANGE_CLASS = {
  up: "text-success-text",
  down: "text-destructive-text",
  flat: "",
} as const;

/** As many tiles in a row as fit, three at most. */
const COLUMNS =
  "repeat(auto-fit, minmax(max(140px, calc((100% - 32px) / 3)), 1fr))";

export function FigureTiles({
  tiles,
  more,
  label,
}: {
  tiles: FigureTile[];
  /** What the data holds beyond the tiles drawn, or null. */
  more: string | null;
  label: string;
}) {
  return (
    <>
      <ul
        data-part="chart-tiles"
        aria-label={label}
        className="m-0 grid list-none gap-4 p-0"
        style={{ gridTemplateColumns: COLUMNS }}
      >
        {tiles.map((tile) => (
          <li
            key={tile.key}
            className="flex min-h-24 min-w-0 flex-col justify-center rounded-lg border px-4 py-3"
          >
            <span
              className="text-[13px] leading-5 break-words"
              style={{ color: SHEET_INK.muted }}
            >
              {tile.name}
            </span>
            <span
              className="text-[28px] leading-9 font-semibold break-words tabular-nums"
              style={{ color: SHEET_INK.mark }}
            >
              {tile.value}
            </span>
            {tile.change ? (
              <span
                data-change={tile.change.direction}
                className={`text-[13px] leading-5 tabular-nums ${CHANGE_CLASS[tile.change.direction]}`}
                style={
                  tile.change.direction === "flat"
                    ? { color: SHEET_INK.muted }
                    : undefined
                }
              >
                {tile.change.text}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {more ? (
        <p
          data-part="chart-tiles-more"
          className="mt-2 mb-0 text-[13px] leading-5"
          style={{ color: SHEET_INK.muted }}
        >
          {more}
        </p>
      ) : null}
    </>
  );
}
