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
  /**
   * Whose Runs the Run menu lists: `current` follows the focused workspace's project, `all` lists
   * every Run, and a project's key keeps that project until `current` is chosen again.
   */
  project: string
  /** The open toolbar menu. */
  menu: 'run' | 'project' | 'workers' | null
  /** How a running Run is followed: agent status events, or polling when those do not arrive. */
  live: LiveMode
  /**
   * Log every agent event in full. Off by default: the lines name panes, sessions and workspaces
   * of every agent in Orca, also of those that are not part of an orchestration.
   */
  debug: boolean
  /** The panel's language. `auto` follows Orca's UI language: Chinese for `zh…`, else English. */
  lang: LangChoice
  /** Which way time runs in the graph. */
  dir: Direction
  /** When this view was written; the newer of two copies wins. */
  rev: number
}

export type LiveMode = 'events' | 'poll'

/** `down`: the newest row is at the bottom, as in a chat. `up`: it is at the top, as in Git Graph. */
export type Direction = 'down' | 'up'

export const VIEW_KEY = 'view'

export const DEFAULT_VIEW: ViewState = {
  runId: null,
  hidden: [],
  expanded: [],
  open: [],
  detail: false,
  project: 'current',
  menu: null,
  live: 'events',
  debug: false,
  lang: 'auto',
  dir: 'down',
  rev: 0
}

/** `current`, `all` or a project's key: Orca's ids are at most 1024 characters, with no control character. */
const PROJECT_KEY = /^[^\u0000-\u001f\u007f]{1,1024}$/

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
    project: typeof raw.project === 'string' && PROJECT_KEY.test(raw.project) ? raw.project : 'current',
    menu: raw.menu === 'run' || raw.menu === 'project' || raw.menu === 'workers' ? raw.menu : null,
    live: raw.live === 'poll' ? 'poll' : 'events',
    debug: raw.debug === true,
    lang: raw.lang === 'zh' || raw.lang === 'en' ? raw.lang : 'auto',
    dir: raw.dir === 'up' ? 'up' : 'down',
    rev: typeof raw.rev === 'number' && raw.rev > 0 ? raw.rev : 0
  }
}

export function toggled(list: string[], item: string): string[] {
  return list.includes(item) ? list.filter((other) => other !== item) : [...list, item]
}

/**
 * "Show all" in the Workers menu shows the workers it lists. A worker it does not list, such as
 * one in another project, keeps the choice the user made for it.
 */
export function showListed(hidden: string[], listed: string[]): string[] {
  return hidden.filter((id) => !listed.includes(id))
}
