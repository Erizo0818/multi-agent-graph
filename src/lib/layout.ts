// Which line pieces each row draws, per lane. Rows are in time order here, oldest first. The
// panel draws them the other way round, newest at the top (see `drawOrder`).
import { COORDINATOR, type GraphRow, type Lane } from './rows'

export type SegmentType =
  /** A vertical line through the whole row. */
  | 'through'
  /** Curves out of the coordinator's node and runs on to the later rows. */
  | 'fork'
  /** Comes from the earlier rows and curves back to the coordinator's node. */
  | 'merge'
  /** Starts at this row's node and runs on to the later rows. */
  | 'start'
  /** Comes from the earlier rows and stops at this row's node. */
  | 'end'

export type Segment = { lane: string; column: number; type: SegmentType; active: boolean }

export type RowLayout = { segments: Segment[]; nodeColumn: number }

/**
 * The order in which rows are drawn: the newest at the top, as in Git Graph. Everything else
 * keeps time order. Turned over, an expanded round has its steps above it with the newest step
 * first, and the note about steps that could not be read lies under the oldest step.
 */
export function drawOrder<T>(inTimeOrder: T[]): T[] {
  return [...inTimeOrder].reverse()
}

/** `rows` are in time order. `lanes` are the visible lanes in column order, coordinator first. */
export function layoutRows(rows: GraphRow[], lanes: Lane[], runningLanes: string[] = []): RowLayout[] {
  const column = new Map<string, number>(lanes.map((lane, index) => [lane.id, index]))
  const layouts: RowLayout[] = rows.map((row) => ({ segments: [], nodeColumn: column.get(row.lane) ?? 0 }))
  const last = rows.length - 1

  if (column.has(COORDINATOR) && rows.length > 1) {
    rows.forEach((_, index) => {
      const type: SegmentType = index === 0 ? 'start' : index === last ? 'end' : 'through'
      layouts[index].segments.push({ lane: COORDINATOR, column: 0, type, active: false })
    })
  }

  for (const lane of lanes) {
    if (lane.id === COORDINATOR) continue
    const at = column.get(lane.id)!
    let open = false
    let lastFork = -1
    const mine: { index: number; segment: Segment }[] = []
    rows.forEach((row, index) => {
      const touches = row.workers?.includes(lane.id) ?? false
      let type: SegmentType | null = null
      if (touches && row.kind === 'dispatch') {
        type = 'fork'
        open = true
        lastFork = mine.length
      } else if (touches && row.kind === 'merge') {
        type = 'merge'
        open = false
      } else if (open) {
        type = 'through'
      }
      if (type) mine.push({ index, segment: { lane: lane.id, column: at, type, active: false } })
    })
    // Why: only the round that is still running gets the moving dots.
    if (open && lastFork >= 0 && runningLanes.includes(lane.id)) {
      for (const item of mine.slice(lastFork)) item.segment.active = true
    }
    for (const item of mine) layouts[item.index].segments.push(item.segment)
  }
  return layouts
}
