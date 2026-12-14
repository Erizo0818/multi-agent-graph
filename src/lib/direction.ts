// The graph runs down, newest row at the bottom as in a chat, or up, newest row at the top as in
// Git Graph. Rows, layouts and row keys are always in time order; only the drawing turns over.
import type { SegmentType } from './layout'
import type { Direction } from './view'

/**
 * The order in which rows are drawn, from the top of the panel. Turned up, an expanded round has
 * its steps above it with the newest step first, and the note about steps that could not be read
 * lies under the oldest step.
 */
export function drawOrder<T>(inTimeOrder: T[], dir: Direction): T[] {
  return dir === 'down' ? inTimeOrder : [...inTimeOrder].reverse()
}

const TURNED: Record<SegmentType, SegmentType> = { through: 'through', fork: 'merge', merge: 'fork', start: 'end', end: 'start' }

/**
 * The shape to draw for a line piece. The shapes are those of a graph that runs down: a fork
 * leaves its row through the bottom. Turned up, a line that goes on in time leaves through the
 * top, which is the shape of a merge.
 */
export function drawnAs(type: SegmentType, dir: Direction): SegmentType {
  return dir === 'down' ? type : TURNED[type]
}

/** Browsers report scroll positions in fractions of a pixel. */
const SLACK = 2

/** The scroll position that shows the newest rows: the bottom when time runs down, else the top. */
export function newestScrollTop(dir: Direction, scrollHeight: number, clientHeight: number): number {
  return dir === 'down' ? Math.max(0, scrollHeight - clientHeight) : 0
}

export function atNewestEnd(dir: Direction, scrollTop: number, scrollHeight: number, clientHeight: number): boolean {
  return Math.abs(scrollTop - newestScrollTop(dir, scrollHeight, clientHeight)) < SLACK
}
