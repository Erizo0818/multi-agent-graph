// Which line pieces each row draws, per lane. Rows are in time order here, oldest first. The
// panel may draw them the other way round, newest at the top (see ./direction).
import { COORDINATOR, type GraphRow, type Lane, type Thread } from './rows'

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

/** A piece of a subagent's thin line: it runs beside the line of the worker in `column`. */
export type ThreadSegment = { column: number; slot: number; slots: number; type: Exclude<SegmentType, 'start'>; active: boolean }

export type RowLayout = {
  segments: Segment[]
  nodeColumn: number
  threads: ThreadSegment[]
  /** The row's node is on a thin line, not on its worker's line. */
  nodeSlot?: { slot: number; slots: number }
}

/**
 * How far a thin line runs to the right of its worker's line, in pixels: the first one a little
 * off, the others spread over the gap to the next line. Many lines get closer, never past the gap.
 */
export function slotOffset(slot: number, slots: number, gap: number): number {
  const first = Math.min(6, gap * 0.45)
  const step = slots > 1 ? Math.min(3, (gap - 1.5 - first) / (slots - 1)) : 0
  return first + slot * step
}

/** `rows` are in time order. `lanes` are the visible lanes in column order, coordinator first. */
export function layoutRows(rows: GraphRow[], lanes: Lane[], runningLanes: string[] = [], threads: Thread[] = []): RowLayout[] {
  const column = new Map<string, number>(lanes.map((lane, index) => [lane.id, index]))
  const layouts: RowLayout[] = rows.map((row) => ({ segments: [], nodeColumn: column.get(row.lane) ?? 0, threads: [] }))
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

  const indexOf = new Map(rows.map((row, index) => [row.key, index]))
  for (const thread of threads) {
    const at = column.get(thread.lane)
    const from = indexOf.get(thread.from)
    const to = indexOf.get(thread.to)
    const node = indexOf.get(thread.node)
    if (at === undefined || from === undefined || to === undefined || node === undefined || to <= from) continue
    const piece = (type: ThreadSegment['type']): ThreadSegment => ({ column: at, slot: thread.slot, slots: thread.slots, type, active: thread.active })
    layouts[from].threads.push(piece('fork'))
    for (let index = from + 1; index < to; index += 1) layouts[index].threads.push(piece('through'))
    layouts[to].threads.push(piece(thread.back ? 'merge' : 'end'))
    layouts[node].nodeSlot = { slot: thread.slot, slots: thread.slots }
  }
  return layouts
}
