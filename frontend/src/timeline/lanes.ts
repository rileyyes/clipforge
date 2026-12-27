// Phase 24: laying things out on the timeline.
import type { Timeline, Track } from "./types";

export interface Heights { video: number; audio: number }
/** Empty tracks stay thin, so the ones with clips get the room. */
export const EMPTY_H = 26;
export const trackHeight = (t: Track, h: Heights) => (t.clips.length ? h[t.kind] : EMPTY_H);
export const tracksHeight = (tl: Timeline, h: Heights) => tl.tracks.reduce((s, t) => s + trackHeight(t, h) + 1, 0);

/** Put overlapping items on separate rows (up to `max`), so none hides another. `least` is the
 *  shortest time an item takes up on screen (tiny ones still need room to click). */
export function packRows<T extends { start: number; duration: number }>(items: T[], max: number, least = 0): { list: (T & { row: number })[]; rows: number } {
  const ends: number[] = [];
  const list = [...items].sort((a, b) => a.start - b.start || b.duration - a.duration).map((x) => {
    let row = ends.findIndex((e) => x.start >= e - 1e-6);
    if (row < 0) row = ends.length < max ? ends.length : ends.indexOf(Math.min(...ends));
    ends[row] = Math.max(ends[row] ?? 0, x.start + Math.max(least, x.duration));
    return { ...x, row };
  });
  return { list, rows: Math.max(1, ends.length) };
}
