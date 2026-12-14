// What the panel remembers between loads. The page closes whenever the panel is hidden, so this
// lives in the plugin's storage.
import type { LangChoice } from './i18n'

export type ViewState = {
  /** The selected Run; null selects the newest one. */
  runId: string | null
  /** Hidden lanes (task ids). */
  hidden: string[]
  /** Dispatches expanded to steps. */
  expanded: string[]
  /** Rows whose detail block is open. */
  open: string[]
  /** Expand everything. */
  detail: boolean
  scrollTop: number
  /** The open toolbar menu. */
  menu: 'run' | 'workers' | null
  /** How a running Run is followed: agent status events, or polling when those do not arrive. */
  live: LiveMode
  /**
   * Log every agent event in full. Off by default: the lines name panes, sessions and workspaces
   * of every agent in Orca, also of those that are not part of an orchestration.
   */
  debug: boolean
  /** The panel's language. `auto` follows Orca's UI language: Chinese for `zh…`, else English. */
  lang: LangChoice
  /** When this view was written; the newer of two copies wins. */
  rev: number
}

export type LiveMode = 'events' | 'poll'

export const VIEW_KEY = 'view'

export const DEFAULT_VIEW: ViewState = {
  runId: null,
  hidden: [],
  expanded: [],
  open: [],
  detail: false,
  scrollTop: 0,
  menu: null,
  live: 'events',
  debug: false,
  lang: 'auto',
  rev: 0
}

function strings(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((item): item is string => typeof item === 'string'))].slice(-limit)
}

export function normalizeView(value: unknown): ViewState {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  return {
    runId: typeof raw.runId === 'string' && raw.runId ? raw.runId : null,
    hidden: strings(raw.hidden, 200),
    expanded: strings(raw.expanded, 100),
    open: strings(raw.open, 300),
    detail: raw.detail === true,
    scrollTop: typeof raw.scrollTop === 'number' && raw.scrollTop > 0 ? Math.round(raw.scrollTop) : 0,
    menu: raw.menu === 'run' || raw.menu === 'workers' ? raw.menu : null,
    live: raw.live === 'poll' ? 'poll' : 'events',
    debug: raw.debug === true,
    lang: raw.lang === 'zh' || raw.lang === 'en' ? raw.lang : 'auto',
    rev: typeof raw.rev === 'number' && raw.rev > 0 ? raw.rev : 0
  }
}

export function toggled(list: string[], item: string): string[] {
  return list.includes(item) ? list.filter((other) => other !== item) : [...list, item]
}
