export type Ask = 'ok' | 'yesno' | 'choice' | 'text'

export type Decision = {
  id: string
  title: string
  recommendation?: string
  /** A few plain sentences: what this is about and why it matters; shown on demand. */
  detail?: string
  group?: string
  ask?: Ask
  choices?: string[]
  answer?: string
  /** The question changed after the user had picked; the old pick was cleared. */
  changed?: boolean
}

export type Dropped = { id: string; title: string; group?: string }

declare module 'claude-code' {
  interface PluginState {
    rozhodni: {
      decisions: Shaped<Decision[]>
      tab: string
      expanded: Record<string, boolean>
      /** Ids the user removed with "Zruš": a later post of one is skipped. */
      cancelled: string[]
      /** Dropped with "Zruš" since the last message: said once, in front of the next one. */
      unreported: Dropped[]
    }
  }
}
