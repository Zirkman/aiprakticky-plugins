// The "Rozhodni" pane: the questions a session leaves for the user, beside the chat.
//
// A session posts each decision with mcp__rozhodni__post; the user picks options in the pane. The
// picks go out either with the next typed prompt (the plugin puts them in front of what they wrote:
// a comment is written in the real prompt box, with mouse and editing) or by "Odoslať" alone;
// either way the session gets a prompt headed "Rozhodnutia z panelu". Sent decisions leave the
// pane; unanswered ones stay.
//
// Who gets the tools: a session that draws on a surface; the tool descriptions carry all the
// guidance (a user plugin's prompt.compose hook can be skipped by an organization's policy).
// Left out, mechanically: a session started with ROZHODNI_PANE=off (an automated worker whose pane
// nobody watches), a subagent (tool.offer), and a session with no surface (`claude -p`).
//
// Design adapted from koomai/claude-kit plugins/decisions 0.1.7 (MIT, Copyright (c) 2026
// Sid K), written anew; the terminal fact below is theirs. See LICENSE.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Ask, Decision, Dropped } from '../types'

const PANE = 'rozhodni'
const ALL = 'Všetko'
const OTHER = 'Ostatné'
const POST_TOOL = 'mcp__rozhodni__post'
const RESOLVE_TOOL = 'mcp__rozhodni__resolve'
const HEADER = 'Rozhodnutia z panelu'
const OWN_TEXT = 'Moja správa:'
// A "text" question is answered by their next typed prompt, which takes it out of the pane.
export const IN_PROMPT = 'v mojej správe nižšie'
// "Zruš" on any question removes it at once and starts no turn (a question settled meanwhile is
// just dropped). The session learns it in front of the user's next message, so it stops reminding
// them of it. The id is remembered, so a later post of it is skipped.
export const CANCEL = 'Zruš'
const COMMENT_HINT = 'Zvoľ možnosti a ak máš komentár, napíš ho a odošli ako normálny prompt. Vybrané možnosti sa odošlú spolu s ním.'
const HINT = 'Esc vráti kurzor do promptu · o alebo Odoslať pošle výbery bez textu · ctrl+x a potom x zavrie panel'

// Change the tag when a decision's fields change: it declines what an earlier version
// stored, which outlives a reload.
const decisions = atom({ plugin: 'rozhodni', key: 'decisions' } as const, [], { shape: 'decisions-3' })
const tab = atom({ plugin: 'rozhodni', key: 'tab' } as const, ALL)
// Which decisions show their detail; all start folded.
const expanded = atom({ plugin: 'rozhodni', key: 'expanded' } as const, {} as Record<string, boolean>)
const cancelled = atom({ plugin: 'rozhodni', key: 'cancelled' } as const, [] as string[])
const unreported = atom({ plugin: 'rozhodni', key: 'unreported' } as const, [] as Dropped[])
const DROPPED = 'Zrušené bez odpovede (nezaoberajme sa tým teraz):'
// Every write of the decisions spells { lasts: 'transcript' } at the call (the host
// accepts it only as a literal there): a resume of the session brings them back. The last write
// decides, so one write without it would stop them coming back.

const ASKS = ['ok', 'yesno', 'choice', 'text'] as const

const POST_DESCRIPTION = [
  'Posts decisions for the user to the "Rozhodni" pane beside the chat, where they pick their answers; the answers reach you as a prompt headed "Rozhodnutia z panelu", alone or in front of their next typed prompt (after "Moja správa:", their own words: comments, answers to "text" questions).',
  'Use it for every question the user must answer, confirm, test or choose before you can go on, instead of writing it in your reply or asking with AskUserQuestion, and end that reply with one sentence saying how many wait in the pane. When the answers arrive, act on each. A question that no longer applies, also one a later message of theirs settled or made irrelevant: remove it yourself with mcp__rozhodni__resolve, without asking (the pane closes after the last one). If this tool is refused with "failed to save", ask in your reply instead.',
  'One decision = one question the user must answer. Posting an id that is still open updates it in place: the answer stays only when the question (title, recommendation, detail, ask, choices) is unchanged, otherwise it is cleared and they answer again. An answered decision leaves the pane when the user sends it; to follow up, post a new id.',
  'The user can drop any question with "Zruš" when it no longer matters: it leaves the pane at once, and their next message starts with it under "Zrušené bez odpovede": never remind them of it or count it as waiting. A later post of that id is skipped, and the result says so.',
  'Write title, recommendation and detail in the language the user writes to you in (Slovak, Czech or any other): title a full question, recommendation the answer you recommend and in a few words why (the pane labels it "Odporúčam:"), detail in plain words for a reader who may not read the code: why this comes up (what happened or what is changing, and why), what the recommended answer changes and what the other answer means. File paths, exact wording to be written, ids, commands and code only where the decision really depends on them. No framing sentence ("o čo ide", "prečo na tom záleží"), no repeat of the title or recommendation, no filler; they open it on demand.',
].join(' ')

const POST_SCHEMA = {
  type: 'object',
  properties: {
    decisions: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Short stable id (e.g. "eshop-platba"); reuse it to update the same open decision' },
          title: { type: 'string', description: 'The decision as one full question, in the user\'s language, that makes sense without the conversation' },
          recommendation: {
            type: 'string',
            description: 'The answer you recommend and, in a few words, why (e.g. "Áno, teraz: u teba funguje celý."). The pane prints "Odporúčam:" before it, so do not start with that word. Plain words, in the user\'s language.',
          },
          detail: {
            type: 'string',
            description: 'In plain words and the user\'s language, for a reader who may not read the code: why this comes up (what happened or what is changing, and why), what the recommended answer changes and what the other answer means. File paths, exact wording to be written, ids, commands and code only where the decision really depends on them. No framing sentence, no repeat of the title, no filler. Folded in the pane until the user opens it.',
          },
          group: { type: 'string', description: 'Tab it sits under, e.g. the repo or project name' },
          ask: {
            type: 'string',
            enum: [...ASKS],
            description: 'ok: OK / Nie (approve a recommendation). yesno: Áno / Nie. choice: one of `choices`. text: only when the answer cannot be listed as choices; needs a recommendation, which the OK button in the pane accepts ("Odpoveď: OK"), or the user writes their own answer in their next typed prompt, which takes the question out of the pane with it (listed with "Odpoveď: v mojej správe nižšie"; if that message did not answer it, post it again). Omit for a row that only informs.',
          },
          choices: { type: 'array', items: { type: 'string' }, description: 'The named options, at least two, when ask is choice' },
        },
        required: ['id', 'title'],
      },
    },
  },
  required: ['decisions'],
}


const RESOLVE_SCHEMA = {
  type: 'object',
  properties: {
    ids: { type: 'array', minItems: 1, items: { type: 'string' }, description: 'Ids of open decisions that no longer apply' },
  },
  required: ['ids'],
}

type Posted = Omit<Decision, 'answer' | 'changed'>

export const optionsFor = (decision: Pick<Decision, 'ask' | 'choices'>): string[] => {
  if (decision.ask === 'ok') return ['OK', 'Nie']
  if (decision.ask === 'yesno') return ['Áno', 'Nie']
  if (decision.ask === 'choice') return decision.choices ?? []
  // A written-answer question always has a button too: OK takes the recommendation, so the pane can
  // always be sent.
  if (decision.ask === 'text') return ['OK']

  return []
}

// The pane prints its own "Odporúčam:" label; a recommendation that already opens with the word
// would read "Odporúčam: Odporúčam áno", so the leading word goes.
export const recommendationText = (value: string) => {
  const rest = value.replace(/^\s*odporúčam\s*:?\s*/i, '')

  return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : value
}

export const groupOf = (decision: Decision) => decision.group?.trim() || OTHER

// A decision whose question changed after they answered counts as unanswered until they touch it again.
export const isAnswered = (decision: Decision) => !decision.changed && Boolean(decision.answer?.trim())

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined)

/** Reads the tool input into decisions, or says exactly what is wrong; nothing is half-posted. */
export const parsePosted = (raw: unknown): { posted: Posted[] } | { error: string } => {
  const list = typeof raw === 'object' && raw !== null ? (raw as { decisions?: unknown }).decisions : undefined
  if (!Array.isArray(list) || list.length === 0) return { error: '`decisions` must be a non-empty array.' }
  const posted: Posted[] = []
  const problems: string[] = []
  list.forEach((one, at) => {
    const value = (typeof one === 'object' && one !== null ? one : {}) as Record<string, unknown>
    const id = text(value.id)
    const title = text(value.title)
    const where = id ? `"${id}"` : `#${at + 1}`
    if (!id || !title) {
      problems.push(`${where}: needs a non-empty id and title`)
      return
    }
    if (posted.some(other => other.id === id)) {
      problems.push(`${where}: the same id twice in one call`)
      return
    }
    if (value.ask !== undefined && !ASKS.includes(value.ask as Ask)) {
      problems.push(`${where}: ask must be one of ${ASKS.join(', ')}, or left out`)
      return
    }
    const ask = value.ask as Ask | undefined
    const choices = Array.isArray(value.choices) ? value.choices.map(text).filter((c): c is string => c !== undefined) : undefined
    if (ask === 'choice' && (!choices || new Set(choices).size < 2)) {
      problems.push(`${where}: ask "choice" needs at least two different choices`)
      return
    }
    if (ask === 'text' && !text(value.recommendation)) {
      problems.push(`${where}: ask "text" needs a recommendation, the answer the pane's OK button sends (if the answer can be listed, use ask "choice" instead)`)
      return
    }
    posted.push({
      id,
      title,
      recommendation: text(value.recommendation),
      detail: text(value.detail),
      group: text(value.group),
      ask,
      choices: ask === 'choice' ? choices : undefined,
    })
  })
  if (problems.length > 0) return { error: `Nothing was posted. ${problems.join('; ')}.` }

  return { posted }
}

const sameQuestion = (a: Posted, b: Posted) =>
  a.title === b.title &&
  a.recommendation === b.recommendation &&
  a.detail === b.detail &&
  a.ask === b.ask &&
  JSON.stringify(a.choices ?? []) === JSON.stringify(b.choices ?? [])

/**
 * Adds new decisions at the end; an open one with the same id is updated in place. Their answer
 * survives only an unchanged question: an answer given to other words must never be sent as their
 * answer to these. A changed question is marked, so they see it changed and pick again.
 */
export const merge = (list: Decision[], posted: Posted[]): { next: Decision[]; cleared: string[] } => {
  const next = [...list]
  const cleared: string[] = []
  for (const one of posted) {
    const at = next.findIndex(existing => existing.id === one.id)
    if (at === -1) {
      next.push({ ...one })
      continue
    }
    const kept = next[at] as Decision
    if (sameQuestion(kept, one)) {
      next[at] = { ...one, answer: kept.answer, changed: kept.changed }
      continue
    }
    const hadAnswer = Boolean(kept.answer?.trim())
    if (hadAnswer) cleared.push(one.id)
    next[at] = { ...one, changed: hadAnswer || undefined }
  }

  return { next, cleared }
}

const indent = (value: string) => value.trim().replace(/\n/g, '\n   ')

/**
 * The prompt the session gets: every answered decision word for word, what stays open, and their
 * own typed text, when the picks ride on a prompt they wrote.
 */
export const compose = (list: Decision[], own?: string, dropped: Dropped[] = []): string => {
  const lines = [HEADER, '']
  const groupOfLine = (one: { group?: string }) => (one.group?.trim() ? `[${one.group.trim()}] ` : '')
  list.filter(isAnswered).forEach((decision, i) => {
    lines.push(`${i + 1}. ${groupOfLine(decision)}${decision.title} (id: ${decision.id})`)
    if (decision.recommendation) lines.push(`   Odporúčanie: ${indent(decision.recommendation)}`)
    if (decision.answer?.trim()) lines.push(`   Odpoveď: ${indent(decision.answer)}`)
    lines.push('')
  })
  if (dropped.length > 0) {
    lines.push(DROPPED)
    dropped.forEach(one => lines.push(`- ${groupOfLine(one)}${one.title} (id: ${one.id})`))
    lines.push('')
  }
  const waiting = list.filter(one => !isAnswered(one))
  if (waiting.length > 0) {
    lines.push(`V paneli ostáva nezodpovedaných: ${waiting.length} (id: ${waiting.map(one => one.id).join(', ')}).`)
  }
  if (own?.trim()) lines.push('', OWN_TEXT, own.trim())

  return lines.join('\n').trimEnd()
}

// Terminal fact: the focus ring keeps its position in the list when elements above it
// appear or vanish, so the plugin remembers the key under the ring and puts it back.
export const tabKey = (name: string) => `tab:${name}`
export const optionKey = (id: string, at: number) => `opt:${id}:${at}`
export const detailKey = (id: string) => `det:${id}`
export const cancelKey = (id: string) => `cancel:${id}`

const stopsOf = (tabs: string[], shown: Decision[]) => [
  ...tabs.map(tabKey),
  ...shown.flatMap(decision => [
    ...(decision.detail ? [detailKey(decision.id)] : []),
    ...optionsFor(decision).map((_, at) => optionKey(decision.id, at)),
    cancelKey(decision.id),
  ]),
  ...(shown.length > 0 ? ['send'] : []),
]

/** After a pick or a cancel the ring goes to the next decision's first button, or to Send after the last. */
export const targetAfterPick = (shown: Decision[], id: string) => {
  const next = shown[shown.findIndex(one => one.id === id) + 1]
  if (!next) return 'send'

  return optionsFor(next).length > 0 ? optionKey(next.id, 0) : cancelKey(next.id)
}

const view = async ($: EngineInterface) => {
  const list = await read($, decisions)
  const groups = [...new Set(list.map(groupOf))]
  const current = await read($, tab)
  const active = current !== ALL && groups.includes(current) ? current : ALL
  const shown = active === ALL ? list : list.filter(one => groupOf(one) === active)
  // Tabs only earn their row with two groups or more.
  const tabs = groups.length > 1 ? [ALL, ...groups].slice(0, 9) : []
  return { list, active, shown, tabs, stops: stopsOf(tabs, shown) }
}

const openPane = async ($: EngineInterface, focus?: true) => {
  const count = (await read($, decisions)).length
  // No fill of its own: the pane shows the terminal's background, the same as the chat beside it.
  // Each open sets it anew, so it stays in this one call.
  const opened = await $.ui.open({ id: PANE, title: count ? `Rozhodni ${count}` : 'Rozhodni', focus, backgroundColor: 'transparent' })
  // The band above the prompt shows only while the pane is not on screen: redraw it.
  $.ui.invalidate('ui.render')

  return opened
}

// "1 rozhodnutie čaká", "2 rozhodnutia čakajú", "5 rozhodnutí čaká"
export const waitingLine = (count: number) =>
  count === 1
    ? '1 rozhodnutie čaká na teba'
    : count >= 2 && count <= 4
      ? `${count} rozhodnutia čakajú na teba`
      : `${count} rozhodnutí čaká na teba`

// "1 vybraná odpoveď pôjde", "2 vybrané odpovede pôjdu", "5 vybraných odpovedí pôjde"
export const pickedLine = (count: number) =>
  count === 1
    ? '1 vybraná odpoveď pôjde s tvojou ďalšou správou'
    : count >= 2 && count <= 4
      ? `${count} vybrané odpovede pôjdu s tvojou ďalšou správou`
      : `${count} vybraných odpovedí pôjde s tvojou ďalšou správou`

let ring = ''

const focusOn = async ($: EngineInterface, key: string | undefined) => {
  if (!key) return
  const moved = await $.ui.focus({ requestId: PANE, key }).catch(() => ({ deny: 'failed' }))
  if (!moved.deny) ring = key
}

const restoreRing = async ($: EngineInterface) => {
  if (!ring) return
  const { stops } = await view($)
  await focusOn($, stops.includes(ring) ? ring : stops[0])
}

const patch = ($: EngineInterface, id: string, change: Partial<Decision>) =>
  update($, decisions, list => list.map(one => (one.id === id ? { ...one, ...change, changed: undefined } : one)), { lasts: 'transcript' })

const pickOption = async ($: EngineInterface, id: string, value: string) => {
  await patch($, id, { answer: value })
  const { shown } = await view($)
  await focusOn($, targetAfterPick(shown, id))
}

const cancel = async ($: EngineInterface, id: string) => {
  const { shown } = await view($)
  const target = targetAfterPick(shown, id)
  const gone = shown.find(one => one.id === id)
  await update($, decisions, list => list.filter(one => one.id !== id), { lasts: 'transcript' })
  if (gone) {
    const note: Dropped = { id, title: gone.title, group: gone.group }
    await update($, unreported, all => [...all.filter(one => one.id !== id), note], { lasts: 'transcript' })
  }
  await update($, cancelled, ids => (ids.includes(id) ? ids : [...ids, id]), { lasts: 'transcript' })
  await fixTab($)
  if (await closeIfEmpty($)) return
  await openPane($)
  await focusOn($, target)
}

// A tab whose group has no decision left falls back to all, so a later post into that group
// does not silently reopen a filtered view.
const fixTab = async ($: EngineInterface) => {
  const list = await read($, decisions)
  await update($, tab, current => (current === ALL || list.some(one => groupOf(one) === current) ? current : ALL))
}

// Answers taken out by a send whose prompt has not entered yet. A post of one of these ids is
// refused: the session would otherwise ask again what the user already answered, and a dropped
// prompt could not put the answer back.
// Each entry carries the send that took it, so one send never clears another's.
const inFlight = new Map<string, { decision: Decision; send: symbol }>()

const toggleDetail = ($: EngineInterface, id: string) =>
  update($, expanded, all => ({ ...all, [id]: !all[id] }))

const showTab = async ($: EngineInterface, name: string) => {
  await update($, tab, () => name)
  await focusOn($, tabKey(name))
}

/**
 * Takes the answered decisions out of the pane in the same write that reads them, and marks
 * them in flight there, so a second take, or a post landing meanwhile, can neither send them
 * twice nor lose a newer version. `putBack` returns them when their prompt does not enter.
 */
const takeAnswered = async ($: EngineInterface, withText?: true) => {
  const mine = Symbol('send')
  let taken: Decision[] = []
  let waiting: Decision[] = []
  // As they stood in the pane: a "text" question taken with a prompt that then did not enter
  // goes back unanswered, not with the stand-in answer.
  let originals: Decision[] = []
  // The write may run again on a version miss: each run first undoes its own marks.
  await update($, decisions, all => {
    taken.forEach(one => inFlight.get(one.id)?.send === mine && inFlight.delete(one.id))
    // Their typed prompt is the answer to every open "text" question: they go with it.
    const goes = (one: Decision) => isAnswered(one) || (withText === true && one.ask === 'text')
    originals = all.filter(goes)
    taken = all.filter(goes).map(one => (isAnswered(one) ? one : { ...one, answer: IN_PROMPT, changed: undefined }))
    waiting = all.filter(one => !goes(one))
    taken.forEach(one => inFlight.set(one.id, { decision: one, send: mine }))
    return waiting
  }, { lasts: 'transcript' })
  const settle = () => taken.forEach(one => inFlight.get(one.id)?.send === mine && inFlight.delete(one.id))
  const putBack = async (reason: string) => {
    settle()
    let skipped: string[] = []
    await update($, decisions, all => {
      skipped = originals.filter(one => all.some(other => other.id === one.id)).map(one => one.id)
      return [...originals.filter(one => !skipped.includes(one.id)), ...all]
    }, { lasts: 'transcript' })
    const lost = skipped.length ? ` Nevrátil som: ${skipped.join(', ')} (medzitým prišli znova).` : ''
    $.ui.toast(`Odpovede sa neodoslali (${reason}). Vrátil som ich do panelu.${lost}`)
  }

  return { taken, waiting, settle, putBack }
}

// An empty pane only takes room beside the chat: it closes when its last
// decision leaves, and the next post opens it again.
const closeIfEmpty = async ($: EngineInterface) => {
  if ((await read($, decisions)).length > 0) return false
  // Closed without asking ui.panes first: in the desktop app the empty pane stayed open after the
  // last answer, so the roster is not trusted to list it there. Closing a pane that is not
  // open changes nothing; a failure must not undo the send.
  await $.ui.close({ id: PANE }).catch(() => undefined)

  return true
}

// The drops said in a prompt that entered are said: they leave the list (a newer drop stays).
const reported = async ($: EngineInterface, said: Dropped[]) => {
  await update($, unreported, all => all.filter(one => !said.some(other => other.id === one.id)), { lasts: 'transcript' })
}

/** "Odoslať": the picks alone, as a prompt of the user's. */
const send = async ($: EngineInterface) => {
  const { taken, waiting, settle, putBack } = await takeAnswered($)
  if (taken.length === 0) {
    $.ui.toast(waiting.length ? 'Najprv vyber odpoveď.' : 'V paneli nie je nič na odoslanie.')
    return
  }
  const drops = await read($, unreported)
  // The user's press sends their own answers: they enter as their words, and the turn counts as theirs.
  void $.prompt
    .submit({ text: compose([...taken, ...waiting], undefined, drops), asUser: true, consent: 'Používateľ odoslal odpovede v paneli Rozhodni' })
    .then(result => (result.drop !== undefined ? putBack(result.drop) : (settle(), reported($, drops))))
    .catch(error => putBack(error instanceof Error ? error.message : String(error)))
  await fixTab($)
  if (await closeIfEmpty($)) return
  await openPane($)
  const { stops } = await view($)
  await focusOn($, stops[0])
}

/**
 * What the model reads beside a typed prompt while questions still wait, and the user never sees:
 * so a session can drop the ones that message settled or made irrelevant, and the pane closes
 * after the last.
 */
export const waitingNote = (waiting: Decision[]) =>
  waiting.length === 0
    ? undefined
    : [
        `Rozhodni pane: ${waiting.length} question(s) the user has not answered still wait:`,
        ...waiting.map(one => `- ${one.title} (id: ${one.id})`),
        'If this message of theirs settled any of them or made them irrelevant, remove those with mcp__rozhodni__resolve without asking; the pane closes after the last. Leave the rest as they are, with no reminder.',
      ].join('\n')

/** A prompt the user typed (not a plugin's, a notification, a slash command or a hidden one). */
// The desktop app sends typed messages through the SDK ('sdk'), the same kind a `claude -p` script's
// turn has: one is the user's while some surface draws the session.
export const isTypedPrompt = (
  e: { text: string; origin?: { kind: string }; command?: unknown; isMeta?: true },
  surfaces: readonly string[] = [],
) =>
  (e.origin === undefined || e.origin.kind === 'composer' || e.origin.kind === 'bridge' || (e.origin.kind === 'sdk' && surfaces.length > 0)) &&
  e.command === undefined &&
  e.isMeta === undefined &&
  !e.text.trimStart().startsWith('/')

const openIds = async ($: EngineInterface) => {
  const ids = (await read($, decisions)).map(one => one.id)

  return ids.length ? `${ids.length} open in the pane: ${ids.join(', ')}.` : 'The pane is empty.'
}

// Opening the pane and putting the ring back are best effort: the decisions are saved by then,
// so a failure there must not be reported as "not saved" (the model would list them twice).
const showPane = async ($: EngineInterface) => {
  try {
    const opened = await openPane($)
    await restoreRing($)
    return opened.isPlaced
      ? 'The pane is open beside the chat.'
      : // The row above the prompt already says they wait and opens the pane on a click: a "type
        // /rozhodni" line in the reply only repeats it, worse.
        `The pane did not open by itself (${opened.reason ?? 'no surface placed it'}): the decisions wait in it, and the row above the user's prompt says so with a button that opens it. End your reply with the usual one line saying how many wait; do not tell the user how to open the pane, and do not list them in the reply as well.`
  } catch (error) {
    return `The decisions are saved, but the pane could not be shown (${error instanceof Error ? error.message : String(error)}): tell the user in one line to open it with /rozhodni.`
  }
}

// Set at session.start (which a reload runs again): a session started with ROZHODNI_PANE=off, by
// the process's environment alone. Never the working folder: a reload runs session.start with the
// folder of that moment, which may be a worker's worktree the user's own session just stands in.
let isSwitchedOff = false
let isInteractive = true

/**
 * Nobody can see the pane: not interactive AND no surface draws the session (`claude -p`, a script).
 * `isInteractive` alone is not it: the Claude desktop app runs a session through the SDK, so it is
 * false there while a person answers in the app. Read when asked, as surfaces attach and detach.
 */
export const isHeadless = (interactive: boolean, surfaces: readonly string[]) => !interactive && surfaces.length === 0
const isOff = async ($: EngineInterface) => isSwitchedOff || isHeadless(isInteractive, await $.session.surfaces())

/**
 * Tells the user a new question waits. Inside cmux through `cmux notify` on this session's own tab:
 * `$.ui.notify` does reach cmux through its Notification hook, but cmux shows only a finished
 * turn, an idle prompt or an approval, and drops a notification that arrives while the agent still
 * works as "stale", which is exactly when a question is posted.
 * Elsewhere (the Claude app, a plain terminal, a background session) their own notification channel.
 */
const notifyNew = async ($: EngineInterface, text: string) => {
  // A background session (`claude --bg`) carries the tab of whoever started the background service,
  // the same one for all of them: cmux would mark another session's tab. The user's channel writes
  // to the terminal that has the session open; with none open nothing arrives.
  const isBackground = (await $.env.get('CLAUDE_CODE_SESSION_KIND')) === 'bg'
  const surface = isBackground ? undefined : await $.env.get('CMUX_SURFACE_ID')
  const cli = await $.env.get('CMUX_BUNDLED_CLI_PATH')
  if (surface && cli) {
    const ran = await $.process.run([cli, 'notify', '--title', 'Rozhodni', '--body', text, '--surface', surface]).catch(() => undefined)
    if (ran?.exitCode === 0) return
  }
  await $.ui.notify(text, { title: 'Rozhodni' })
}

const servePost = async ($: EngineInterface, input: unknown) => {
  if (await isOff($)) {
    return { deny: 'The Rozhodni pane is off in this session (ROZHODNI_PANE=off, or nobody is there to see it): write the question into your reply or report instead.' }
  }
  const parsed = parsePosted(input)
  if ('error' in parsed) return { deny: parsed.error }
  const dropped = await read($, cancelled)
  const skipped = parsed.posted.filter(one => dropped.includes(one.id)).map(one => one.id)
  const answered = parsed.posted.filter(one => !dropped.includes(one.id) && inFlight.has(one.id)).map(one => one.id)
  const posting = parsed.posted.filter(one => !dropped.includes(one.id) && !inFlight.has(one.id))
  const before = await read($, decisions)
  const added = posting.filter(one => !before.some(existing => existing.id === one.id)).length
  let cleared: string[] = []
  if (posting.length > 0) {
    await update($, decisions, list => {
      const merged = merge(list, posting)
      cleared = merged.cleared
      return merged.next
    }, { lasts: 'transcript' })
  }
  await fixTab($)
  const where = posting.length > 0 ? await showPane($) : ''
  // A new question raises a notification; an update of one already open
  // raises none. Fire-and-forget: a failed notification must not fail the post.
  if (added > 0) {
    const fresh = posting.filter(one => !before.some(existing => existing.id === one.id))
    const open = (await read($, decisions)).length
    void notifyNew($, added === 1 ? `${waitingLine(open)}: ${fresh[0]!.title}` : waitingLine(open)).catch(() => undefined)
  }
  const parts = [
    `Posted ${posting.length} (${added} new, ${posting.length - added} updated).`,
    cleared.length ? `The question changed after the user answered, so the answer was cleared and they answer again: ${cleared.join(', ')}.` : '',
    skipped.length ? `Not posted, the user dropped these as no longer relevant; do not post them again: ${skipped.join(', ')}.` : '',
    answered.length ? `Not posted, the user already answered and the answer is in a prompt on its way to you: ${answered.join(', ')}. Read it before asking again.` : '',
    await openIds($),
    where,
    `Answers arrive as a prompt headed "${HEADER}".`,
  ]

  return { result: parts.filter(Boolean).join(' ') }
}

const serveResolve = async ($: EngineInterface, input: unknown) => {
  const raw = typeof input === 'object' && input !== null ? (input as { ids?: unknown }).ids : undefined
  const ids = [...new Set((Array.isArray(raw) ? raw : []).map(text).filter((id): id is string => id !== undefined))]
  if (ids.length === 0) return { deny: '`ids` must name at least one decision id.' }
  const list = await read($, decisions)
  const dropped = await read($, cancelled)
  const known = ids.filter(id => list.some(one => one.id === id))
  const gone = ids.filter(id => !known.includes(id) && dropped.includes(id))
  const unknown = ids.filter(id => !known.includes(id) && !gone.includes(id))
  if (known.length === 0 && gone.length > 0) return { result: `Already gone, the user dropped them: ${gone.join(', ')}. ${await openIds($)}` }
  // Not an error: what resolve is for (the question is not in the pane) already holds. A refusal
  // showed the user a red "Error" row for nothing; the open ids below still catch a typo.
  if (known.length === 0) {
    return { result: `Nothing removed, none of these is open in the pane (the user already sent it, it was never posted, or the id is mistyped): ${unknown.join(', ')}. ${await openIds($)}` }
  }
  await update($, decisions, all => all.filter(one => !known.includes(one.id)), { lasts: 'transcript' })
  await fixTab($)
  if (!(await closeIfEmpty($))) await showPane($)
  const missing = [
    gone.length ? ` Already gone, the user dropped them: ${gone.join(', ')}.` : '',
    unknown.length ? ` Not in the pane (sent by the user, never posted, or mistyped): ${unknown.join(', ')}.` : '',
  ].join('')

  return { result: `Removed ${known.length}: ${known.join(', ')}.${missing} ${await openIds($)}` }
}

const countOf = (input: unknown, field: string) => {
  const list = typeof input === 'object' && input !== null ? (input as Record<string, unknown>)[field] : undefined

  return Array.isArray(list) ? list.length : 0
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    isSwitchedOff = (await $.env.get('ROZHODNI_PANE')) === 'off'
    isInteractive = e.isInteractive
    await $.command.register({ name: 'rozhodni', description: 'Otvorí panel s otvorenými rozhodnutiami pre teba' })
    // In the prompt from the start: every conversation uses it (tool.offer keeps it from
    // the sessions that must not).
    await $.tool.register({ name: 'post', description: POST_DESCRIPTION, inputSchema: POST_SCHEMA, isDeferred: false })
    await $.tool.register({
      name: 'resolve',
      description: 'Removes open decisions from the "Rozhodni" pane by id, when they no longer apply. Answered decisions leave the pane on their own when the user sends them.',
      inputSchema: RESOLVE_SCHEMA,
      isDeferred: false,
    })
    if ((await read($, decisions)).length > 0) void openPane($)

    return next(e)
  })

  // Subagents and switched-off sessions never get the tools: their questions go to whoever started them.
  on('tool.offer', async ($, e, next) => {
    if ((e.tool === POST_TOOL || e.tool === RESOLVE_TOOL) && (e.agentId !== undefined || (await isOff($)))) return { isOffered: false }

    return next(e)
  }).catch(($, e, next) =>
    // fail closed for our own tools only: a failure here must not hand them to a subagent
    next.called || (e.tool !== POST_TOOL && e.tool !== RESOLVE_TOOL) ? next(e) : { isOffered: false },
  )

  // A typed prompt carries the picks waiting in the pane: they go in front of its text, which is
  // the user's comment.
  on('prompt.submit', async ($, e, next) => {
    if (!isTypedPrompt(e, await $.session.surfaces()) || (await isOff($))) return next(e)
    const { taken, waiting, settle, putBack } = await takeAnswered($, true)
    const drops = await read($, unreported)
    const note = waitingNote(waiting)
    const noted = note === undefined ? e : { ...e, context: [...(e.context ?? []), note] }
    if (taken.length === 0 && drops.length === 0) return next(noted)
    const back = (reason: string) => (taken.length > 0 ? putBack(reason) : undefined)
    const entered = await next({ ...noted, text: compose([...taken, ...waiting], e.text, drops) }).catch(async error => {
      await back(error instanceof Error ? error.message : String(error))
      throw error
    })
    if (entered.drop !== undefined) await back(entered.drop)
    else {
      settle()
      await reported($, drops)
    }
    void fixTab($).then(async () => (await closeIfEmpty($)) || openPane($))

    return entered
  }).catch(($, e, next) => next(e)) // a failure here must never stop their prompt: it goes as typed

  on('command.run', { command: 'rozhodni' }, async $ => {
    const opened = await openPane($, true)
    if (!opened.isPlaced) return { text: `Panel Rozhodni sa neotvoril: ${opened.reason}` }

    return { text: 'Panel Rozhodni je otvorený a má kurzor. Esc vráti kurzor do promptu.' }
  })

  on('tool.call', { tool: POST_TOOL }, ($, e) => servePost($, e)).catch(() => ({
    deny: 'The Rozhodni pane failed to save these decisions; ask them in your reply instead.',
  }))

  on('tool.call', { tool: RESOLVE_TOOL }, ($, e) => serveResolve($, e)).catch(() => ({
    deny: 'The Rozhodni pane failed to remove these decisions.',
  }))

  on('ui.focus', { requestId: PANE }, async ($, e, next) => {
    const moved = await next(e)
    if (!moved.deny) ring = e.element ?? ''

    return moved
  }).catch(($, e, next) => next(e)) // never hold the person's focus back because this bookkeeping failed

  // A pane the plugin opens unasked is drawn only from 144 terminal columns (Claude Code's rule);
  // the band row above the prompt has no such floor. So while decisions wait and the pane is not
  // on screen, one row says so, and its button opens the pane: their press opens it at any width.
  // Picks waiting to ride on their next prompt are said here, right above where they type, even
  // with the pane on screen: that is where they learn their comment goes into the prompt.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const list = await read($, decisions)
    if (list.length === 0) return next(e)
    const picked = list.filter(isAnswered).length
    const { Box, Button, Text } = $.ui.resolve(e)
    if (picked > 0) {
      return (
        <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
          <Text>
            <Text bold>Rozhodni:</Text>
            {` ${pickedLine(picked)}`}
          </Text>
          <Button key="send-now" onPress={() => send($)}>
            Odoslať bez textu
          </Button>
        </Box>
      )
    }
    const pane = (await $.ui.panes()).find(one => one.id === PANE)
    if (pane?.isPlaced && pane.isShown) return next(e)

    return (
      <Box flexDirection="row" columnGap={1}>
        <Text>
          <Text bold>Rozhodni:</Text>
          {` ${waitingLine(list.length)}`}
        </Text>
        <Button key="open-pane" variant="primary" onPress={() => openPane($, true)}>
          Otvoriť
        </Button>
      </Box>
    )
  })

  on('ui.close', async ($, e, next) => {
    const closed = await next(e)
    if (e.id === PANE) $.ui.invalidate('ui.render')

    return closed
  }).catch(($, e, next) => next(e)) // a failed redraw must never keep their pane from closing

  on('ui.render', { component: 'ToolUse', props: { tool: POST_TOOL } }, async ($, e, next) => {
    if (e.props.isExpanded) return next(e)
    const { Text } = $.ui.resolve(e)

    return (
      <Text>
        <Text bold>Rozhodni</Text>
        <Text dimColor>{` · do panelu ${countOf(e.props.input, 'decisions')}`}</Text>
      </Text>
    )
  })

  on('ui.render', { component: 'ToolUse', props: { tool: RESOLVE_TOOL } }, async ($, e, next) => {
    if (e.props.isExpanded) return next(e)
    const { Text } = $.ui.resolve(e)

    return (
      <Text>
        <Text bold>Rozhodni</Text>
        <Text dimColor>{` · z panelu ${countOf(e.props.input, 'ids')}`}</Text>
      </Text>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const { list, active, shown, tabs } = await view($)
    const width = Math.max(20, e.props.bodyColumns)
    const answeredCount = list.filter(isAnswered).length
    const open = await read($, expanded)

    return (
      <Box flexDirection="column" width={width}>
        {tabs.length > 0 && (
          <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
            {tabs.map((name, i) => (
              <Button
                key={tabKey(name)}
                hotkey={String(i + 1)}
                variant={name === active ? 'primary' : 'secondary'}
                onPress={() => showTab($, name)}
              >
                {`${name} ${name === ALL ? list.length : list.filter(one => groupOf(one) === name).length}`}
              </Button>
            ))}
          </Box>
        )}

        {list.length === 0 && <Text dimColor>Žiadne otvorené rozhodnutia.</Text>}

        {shown.map(decision => {
          const options = optionsFor(decision)
          const answer = decision.answer?.trim()

          return (
            <Box key={`box:${decision.id}`} flexDirection="column" marginTop={1}>
              <Box flexDirection="row">
                <Text bold>{isAnswered(decision) ? '● ' : '○ '}</Text>
                <Box flexShrink={1}>
                  <Text wrap="wrap">
                    <Text bold>{decision.title}</Text>
                    {answer && <Text color="success">{` → ${answer}`}</Text>}
                  </Text>
                </Box>
              </Box>
              <Box flexDirection="column" paddingLeft={2}>
                {decision.changed && (
                  <Text color="warning" wrap="wrap">Otázka sa zmenila po tvojej odpovedi: odpovedz znova.</Text>
                )}
                {decision.recommendation && (
                  <Text wrap="wrap">
                    <Text bold>Odporúčam: </Text>
                    {recommendationText(decision.recommendation)}
                  </Text>
                )}
                {decision.detail && (
                  <Button key={detailKey(decision.id)} plain dimColor onPress={() => toggleDetail($, decision.id)}>
                    {open[decision.id] ? '▾ Skryť podrobnosti' : '▸ Podrobnosti'}
                  </Button>
                )}
                {decision.detail && open[decision.id] && (
                  <Box paddingLeft={2}>
                    <Text wrap="wrap">{decision.detail}</Text>
                  </Box>
                )}
                {decision.ask === 'text' && !answer && (
                  <Text dimColor wrap="wrap">OK prijme odporúčanie. Inú odpoveď napíš v bežnom prompte: tvoja ďalšia správa odíde ako odpoveď.</Text>
                )}
                <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
                  {options.map((value, at) => (
                    <Button
                      key={optionKey(decision.id, at)}
                      variant={value === answer ? 'primary' : 'secondary'}
                      onPress={() => pickOption($, decision.id, value)}
                    >
                      {value === answer ? `✓ ${value}` : value}
                    </Button>
                  ))}
                  <Button key={cancelKey(decision.id)} plain dimColor onPress={() => cancel($, decision.id)}>
                    {CANCEL}
                  </Button>
                </Box>
              </Box>
            </Box>
          )
        })}

        {list.length > 0 && (
          <Box marginTop={1}>
            <Text bold wrap="wrap">{COMMENT_HINT}</Text>
          </Box>
        )}

        {list.length > 0 && (
          <Box flexDirection="row" columnGap={2}>
            <Button key="send" hotkey="o" variant="primary" onPress={() => send($)}>
              {`Odoslať (${answeredCount}/${list.length})`}
            </Button>
          </Box>
        )}

        <Box marginTop={1}>
          <Text dimColor wrap="wrap">{HINT}</Text>
        </Box>
      </Box>
    )
  })
}
