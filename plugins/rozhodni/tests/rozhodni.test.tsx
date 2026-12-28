// What these tests guard: the risk in this plugin is an answer of the user's that is lost, changed,
// sent twice, or sent as their answer to words they never read, on its way back to the session; or
// a question that lands where nobody sees it. So they drive the real hooks (post → pane →
// press/type → send) and pin the exact text of the prompt that comes back.
// Not tested here (the kit cannot show it; checked by hand in a real session): how a
// live terminal paints the pane, which keys it routes to a focused field rather than a hotkey,
// whether the ring really moves (here only which element the plugin asks for), the empty change
// an Input raises as it clears itself after Enter, and the state coming back on a resume.

import { describe, expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { isTypedPrompt, pickedLine, targetAfterPick, waitingLine } from '../hooks/register'

const POST = 'mcp__rozhodni__post'
const RESOLVE = 'mcp__rozhodni__resolve'
const SURFACES = ['terminal', 'desktop'] as const

const PANE = {
  plugin: 'rozhodni',
  component: 'Pane',
  requestId: 'rozhodni',
  props: {
    title: 'Rozhodni',
    isFocused: true,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

type World = { drop?: string; placed?: boolean; hold?: boolean; shown?: boolean; off?: boolean; surfaces?: string[]; unlisted?: boolean; cmux?: 'ok' | 'fails'; isBackground?: boolean }

/** The engine beneath the plugin: pane placement, focus moves, toasts, and the prompts it submits. */
function world(on: On, w: World = {}) {
  const prompts: { text: string; asUser?: boolean }[] = []
  const contexts: (readonly string[] | undefined)[] = []
  const toasts: string[] = []
  const focuses: string[] = []
  const tools: { name: string; isDeferred?: boolean }[] = []
  let release: (drop?: string) => void = () => undefined
  on('command.register', () => ({ value: { command: 'rozhodni' } }) as never)
  on('tool.register', ($, e) => {
    tools.push(e as never)
    return { value: { name: `mcp__rozhodni__${(e as { name: string }).name}` } } as never
  })
  const opens: { focus?: boolean; backgroundColor?: string }[] = []
  const closes: string[] = []
  let isOpen = true
  on('ui.open', ($, e) => {
    opens.push(e as never)
    isOpen = true
    return { value: w.placed === false ? { isPlaced: false, reason: 'the terminal is too narrow' } : { isPlaced: true } } as never
  })
  // the engine's record of this plugin's panes: shown beside the chat, or waiting undrawn
  on('ui.panes', () => ({
    value: isOpen && !w.unlisted
      ? [{ id: 'rozhodni', title: 'Rozhodni', isShown: w.shown ?? w.placed !== false, isFocused: false, isPlaced: w.shown ?? w.placed !== false }]
      : [],
  }) as never)
  on('ui.close', ($, e) => {
    closes.push(String((e as { id?: string }).id))
    isOpen = false
    return { value: undefined } as never
  })
  // $.ui.focus is answered here as an op: its input names the key the plugin asked for.
  on('ui.focus', ($, e) => {
    focuses.push(String((e as { key?: string }).key))
    return { value: {} } as never
  })
  on('ui.toast', ($, e) => {
    toasts.push(String((e as { text?: unknown }).text ?? ''))
    return { value: undefined } as never
  })
  // native notifications the plugin raised (the engine runs their Notification hooks, cmux among them)
  const notifies: { text: string; title?: string }[] = []
  on('ui.notify', ($, e) => {
    notifies.push(e as never)
    return { value: { isSent: true, channel: 'terminal' } } as never
  })
  on('prompt.submit', ($, e) => {
    const origin = (e as never as { origin?: { kind?: string; asUser?: boolean } }).origin
    prompts.push({ text: e.text, asUser: origin?.kind === 'plugin' && origin.asUser === true })
    contexts.push((e as { context?: readonly string[] }).context)
    const answer = (drop?: string) => (drop ? { drop } : { text: e.text }) as never
    // hold: the session is busy, the prompt waits; the test decides when and how it enters.
    if (w.hold) return new Promise(resolve => (release = drop => resolve(answer(drop))))
    return answer(w.drop)
  })
  // where the session draws now: the terminal unless the test says otherwise
  on('session.surfaces', () => ({ value: w.surfaces ?? ['terminal'] }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  // inside cmux the session carries its tab's id and the path of cmux's own CLI
  const cmuxEnv: Record<string, string> = {
    ...(w.cmux ? { CMUX_SURFACE_ID: 'S-1', CMUX_BUNDLED_CLI_PATH: '/cmux' } : {}),
    ...(w.isBackground ? { CLAUDE_CODE_SESSION_KIND: 'bg' } : {}),
  }
  on('env.get', ($, e) => {
    const name = (e as { name: string }).name
    return { value: name === 'ROZHODNI_PANE' && w.off ? 'off' : cmuxEnv[name] } as never
  })
  const runs: string[][] = []
  on('process.run', ($, e) => {
    runs.push([...((e as { argv: readonly string[] }).argv)])
    return { value: { exitCode: w.cmux === 'fails' ? 1 : 0, stdout: '', stderr: '' } } as never
  })
  // beneath the plugin the engine offers every tool
  on('tool.offer', () => ({ isOffered: true }) as never)
  return { prompts, contexts, toasts, focuses, tools, opens, closes, notifies, runs, release: (drop?: string) => release(drop) }
}

const start = ($: any) => $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
const post = ($: any, decisions: unknown) => $.tool.call({ tool: POST, decisions })
const resolve = ($: any, ids: unknown) => $.tool.call({ tool: RESOLVE, ids })
const refused = (r: any) => r?.isError === true || typeof r?.deny === 'string'
const mount = ($: any, surface: (typeof SURFACES)[number] = 'terminal') => $.ui.mount({ ...PANE, surface })
const until = async (isDone: () => boolean) => {
  const tick = (globalThis as unknown as { setTimeout: (fn: () => void, ms: number) => void }).setTimeout
  for (let i = 0; i < 500 && !isDone(); i++) await new Promise<void>(resolve => tick(resolve, 1))
  expect(isDone()).toBe(true)
}
// A prompt as they type it at the composer.
const typed = ($: any, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' } } as never)
const sendLabel = async (ui: any) => (await ui.find({ key: 'send' }))?.text

const SAMPLE = [
  {
    id: 'web-6-pristup',
    title: 'Ako má zákazník po dlhej neaktivite znova získať prístup (#6)?',
    recommendation: 'Odporúčam jednorazový odkaz na nastavenie hesla s platnosťou 7 dní.',
    group: 'E-shop',
    ask: 'choice',
    choices: ['Odkaz na heslo', 'Nové heslo e-mailom'],
  },
  {
    id: 'web-3-4-vetva',
    title: 'Mám začať opravami #3 a #4 v jednej vetve?',
    recommendation: 'Odporúčam áno: ten istý zoznam v middleware.',
    group: 'E-shop',
    ask: 'yesno',
  },
  {
    id: 'web-13-merge',
    title: 'Mám po tvojich krokoch 1–3 zlúčiť PR #13 a urobiť kontroly po nasadení?',
    group: 'E-shop',
    ask: 'ok',
  },
]
const [PRISTUP, VETVA, MERGE] = SAMPLE as [(typeof SAMPLE)[0], (typeof SAMPLE)[1], (typeof SAMPLE)[2]]

describe('posting', () => {
  test('a new question raises one notification; an update of an open one raises none', async ($, on) => {
    const w = world(on)
    await start($)
    await post($, [VETVA])
    await until(() => w.notifies.length === 1)
    expect(w.notifies[0]).toMatchObject({ title: 'Rozhodni', text: `1 rozhodnutie čaká na teba: ${VETVA.title}` })
    await post($, [{ ...VETVA, recommendation: 'Odporúčam nie.' }])
    await post($, [PRISTUP, MERGE])
    await until(() => w.notifies.length === 2)
    expect(w.notifies[1]?.text).toBe('3 rozhodnutia čakajú na teba')
    expect(w.runs).toHaveLength(0)
  })

  test('inside cmux the notification goes through cmux notify on this tab; if cmux fails, through their channel', async ($, on) => {
    const w = world(on, { cmux: 'ok' })
    await start($)
    await post($, [VETVA])
    await until(() => w.runs.length === 1)
    expect(w.runs[0]).toEqual(['/cmux', 'notify', '--title', 'Rozhodni', '--body', `1 rozhodnutie čaká na teba: ${VETVA.title}`, '--surface', 'S-1'])
    expect(w.notifies).toHaveLength(0)
  })

  test('a background session never notifies through cmux: the tab id it carries belongs to another session', async ($, on) => {
    const w = world(on, { cmux: 'ok', isBackground: true })
    await start($)
    await post($, [VETVA])
    await until(() => w.notifies.length === 1)
    expect(w.runs).toHaveLength(0)
    expect(w.notifies[0]!.text).toContain(VETVA.title)
  })

  test('when cmux notify fails, their own channel still carries it', async ($, on) => {
    const w = world(on, { cmux: 'fails' })
    await start($)
    await post($, [VETVA])
    await until(() => w.notifies.length === 1)
    expect(w.runs).toHaveLength(1)
  })

  test('posted decisions show in the pane with Slovak options, on every surface', async ($, on) => {
    world(on)
    await start($)
    const r = await post($, SAMPLE)
    expect(refused(r)).toBe(false)
    expect(JSON.stringify(r)).toContain('3 open in the pane: web-6-pristup, web-3-4-vetva, web-13-merge')
    for (const surface of SURFACES) {
      const ui = await mount($, surface)
      expect(await ui.find({ type: 'Text', text: /zákazník/ })).toBeDefined()
      expect((await ui.find({ key: 'opt:web-3-4-vetva:0' }))?.text).toContain('Áno')
      expect((await ui.find({ key: 'opt:web-13-merge:1' }))?.text).toContain('Nie')
      expect(await sendLabel(ui)).toContain('Odoslať (0/3)')
      await ui.unmount()
    }
  })

  test('an empty pane says so in Slovak instead of an error', async ($, on) => {
    world(on)
    await start($)
    for (const surface of SURFACES) {
      const ui = await mount($, surface)
      expect(await ui.find({ type: 'Text', text: /Žiadne otvorené rozhodnutia/ })).toBeDefined()
      expect(await ui.find({ key: 'send' })).toBeUndefined()
      await ui.unmount()
    }
  })

  test('a bad decision refuses the whole call with its reason, and nothing is posted', async ($, on) => {
    world(on)
    await start($)
    const cases = [
      [{ id: 'a', title: 'Ktorý?', ask: 'choice', choices: ['Jediný'] }],
      [{ id: 'a', title: 'Prvá?' }, { id: 'a', title: 'Druhá?' }],
      [{ id: 'a', title: '   ' }],
      [{ id: 'a', title: 'X?', ask: 'maybe' }],
      [],
    ]
    const reasons = ['at least two different choices', 'the same id twice', 'non-empty id and title', 'ask must be one of', 'non-empty array']
    for (const [at, decisions] of cases.entries()) {
      const r = await post($, decisions)
      expect(refused(r)).toBe(true)
      expect(JSON.stringify(r)).toContain(reasons[at])
    }
    // one good decision beside a bad one: still nothing posted
    expect(refused(await post($, [{ id: 'ok', title: 'Dobrá?' }, { id: 'zla', title: '' }]))).toBe(true)
    const ui = await mount($)
    expect(await ui.find({ type: 'Text', text: /Žiadne otvorené rozhodnutia/ })).toBeDefined()
    await ui.unmount()
  })

  test('re-posting the same question keeps their answer', async ($, on) => {
    world(on)
    await start($)
    await post($, SAMPLE)
    const ui = await mount($)
    await ui.press({ key: 'opt:web-3-4-vetva:0' })
    await post($, [VETVA])
    expect(await ui.findAll({ key: 'box:web-3-4-vetva' })).toHaveLength(1)
    expect(await sendLabel(ui)).toContain('Odoslať (1/3)')
    await ui.unmount()
  })

  test('a changed question clears their answer, is marked, and is not sent until they answer again', async ($, on) => {
    const w = world(on)
    await start($)
    await post($, [MERGE, PRISTUP])
    const ui = await mount($)
    await ui.press({ key: 'opt:web-13-merge:0' })
    const r = await post($, [{ ...MERGE, title: 'Mám zlúčiť PR #13 a hneď nasadiť do produkcie?' }])
    expect(JSON.stringify(r)).toContain('the answer was cleared')
    expect(await ui.find({ type: 'Text', text: /zmenila po tvojej odpovedi/ })).toBeDefined()
    expect(await sendLabel(ui)).toContain('Odoslať (0/2)')
    await ui.press({ key: 'send' })
    expect(w.prompts).toHaveLength(0)
    // answering the new words counts again, and the mark goes
    await ui.press({ key: 'opt:web-13-merge:0' })
    expect(await ui.find({ type: 'Text', text: /zmenila po tvojej odpovedi/ })).toBeUndefined()
    await ui.press({ key: 'send' })
    expect(w.prompts[0]?.text).toContain('Mám zlúčiť PR #13 a hneď nasadiť do produkcie? (id: web-13-merge)\n   Odpoveď: OK')
    await ui.unmount()
  })

  test('a question changed into a written answer drops the old pick and asks for the answer in the prompt', async ($, on) => {
    const w = world(on)
    await start($)
    await post($, [VETVA])
    const ui = await mount($)
    await ui.press({ key: 'opt:web-3-4-vetva:0' })
    await post($, [{ ...VETVA, title: 'Akú vetvu mám použiť?', ask: 'text' }])
    expect(await ui.find({ type: 'Text', text: /Inú odpoveď napíš v bežnom prompte/ })).toBeDefined()
    expect(await sendLabel(ui)).toContain('Odoslať (0/1)')
    await typed($, 'fix/3-4')
    // the old pick does not go: their prompt is the answer to the new question
    expect(w.prompts.at(-1)?.text).toContain('Akú vetvu mám použiť? (id: web-3-4-vetva)\n   Odporúčanie: Odporúčam áno: ten istý zoznam v middleware.\n   Odpoveď: v mojej správe nižšie')
    expect(w.prompts.at(-1)?.text).not.toContain('Odpoveď: Áno')
    await ui.unmount()
  })

  test('a pane that could not open keeps the decisions, and the session is not told to send the user to /rozhodni', async ($, on) => {
    world(on, { placed: false, shown: false })
    await start($)
    const r = await post($, [PRISTUP])
    expect(refused(r)).toBe(false)
    expect(JSON.stringify(r)).not.toContain('/rozhodni')
    expect(JSON.stringify(r)).toContain('do not tell the user how to open the pane')
    expect(JSON.stringify(r)).toContain('do not list them in the reply as well')
    // what the result promises: the row above their prompt says they wait and opens the pane
    const band = await $.ui.mount(BAND)
    expect(await band.find({ type: 'Text', text: /1 rozhodnutie čaká na teba/ })).toBeDefined()
    expect(await band.find({ key: 'open-pane' })).toBeDefined()
    await band.unmount()
  })
})

const BAND = {
  plugin: 'rozhodni',
  component: 'AbovePrompt',
  requestId: 'band',
  surface: 'terminal',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 80, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const

const offered = async ($: any, extra: Record<string, unknown> = {}) =>
  ((await $.tool.offer({ tool: POST, provider: { plugin: 'rozhodni', tier: 'user' }, for: 'list', ...extra })) as { isOffered: boolean }).isOffered

describe('the look', () => {
  test('every open asks for the chat\'s own background', async ($, on) => {
    const w = world(on)
    await start($)
    await post($, [VETVA, MERGE])
    await resolve($, ['web-3-4-vetva'])
    expect(w.opens.length).toBeGreaterThan(1)
    expect(w.opens.every(one => one.backgroundColor === 'transparent')).toBe(true)
  })
})

describe('who uses the pane', () => {
  test('every conversation with a user gets the tool in its prompt, and its description carries the guidance', async ($, on) => {
    const w = world(on)
    await start($)
    expect(await offered($)).toBe(true)
    const tool = w.tools.find(one => one.name === 'post') as { isDeferred?: boolean; description?: string } | undefined
    expect(tool?.isDeferred).toBe(false)
    // anyone installs this: the questions come in their language, and no tool text assumes who they are
    expect(tool?.description).toContain('in the language the user writes to you in')
    expect(JSON.stringify(w.tools)).not.toMatch(/\b(he|his|him)\b/)
    expect(tool?.description).toContain('instead of writing it in your reply or asking with AskUserQuestion, and end that reply with one sentence saying how many wait in the pane')
  })

  test('a session switched off (ROZHODNI_PANE=off) gets neither, and a post there is refused', async ($, on) => {
    world(on, { off: true })
    await start($)
    expect(await offered($)).toBe(false)
    const r = await post($, [VETVA])
    expect(refused(r)).toBe(true)
    expect(JSON.stringify(r)).toContain('reply or report')
  })

  test('their own session keeps the pane when a reload finds it standing in an fm- worktree', async ($, on) => {
    world(on)
    await start($)
    // a reload runs session.start again, with the folder the session stands in at that moment
    await $.session.start({ cwd: '/home/jana/projekt/.claude/worktrees/fm-build-main', surface: 'terminal', isInteractive: true })
    expect(await offered($)).toBe(true)
    expect(await offered($, { for: 'call' })).toBe(true)
  })

  test('a subagent never gets the tool', async ($, on) => {
    world(on)
    await start($)
    expect(await offered($, { agentId: 'a1', subagentType: 'general-purpose' })).toBe(false)
  })

  test('a script run (not interactive, nothing draws it) gets no tool, and a post there is refused', async ($, on) => {
    world(on, { surfaces: [] })
    await $.session.start({ cwd: '/', surface: null, isInteractive: false })
    expect(await offered($)).toBe(false)
    expect(refused(await post($, [VETVA]))).toBe(true)
  })

  test('the Claude desktop app (an SDK session the app draws) gets the tool, and their message there carries the picks', async ($, on) => {
    const w = world(on, { surfaces: ['desktop'] })
    await $.session.start({ cwd: '/', surface: null, isInteractive: false })
    expect(await offered($)).toBe(true)
    expect(await offered($, { for: 'call' })).toBe(true)
    expect(refused(await post($, [VETVA, MERGE]))).toBe(false)
    const ui = await mount($, 'desktop')
    await ui.press({ key: 'opt:web-3-4-vetva:0' })
    await $.prompt.submit({ text: 'len middleware', origin: { kind: 'sdk' } } as never)
    expect(w.prompts.at(-1)?.text).toContain('Odpoveď: Áno\n\nV paneli ostáva nezodpovedaných: 1 (id: web-13-merge).\n\nMoja správa:\nlen middleware')
    await ui.unmount()
  })

  test('a script\'s own turn (sdk, nothing draws the session) is not the user\'s message', async () => {
    expect(isTypedPrompt({ text: 'x', origin: { kind: 'sdk' } }, [])).toBe(false)
    expect(isTypedPrompt({ text: 'x', origin: { kind: 'sdk' } }, ['desktop'])).toBe(true)
  })
})

describe('the row above the prompt', () => {
  test('while the pane waits undrawn it says how many decisions wait, and its button opens the pane with the keyboard', async ($, on) => {
    const w = world(on, { placed: false })
    await start($)
    await post($, [PRISTUP, VETVA])
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...BAND, surface } as never)
      expect(await ui.find({ type: 'Text', text: /2 rozhodnutia čakajú na teba/ })).toBeDefined()
      await ui.press({ key: 'open-pane' })
      expect(w.opens.at(-1)?.focus).toBe(true)
      await ui.unmount()
    }
  })

  test('it stays away while the pane is on screen', async ($, on) => {
    world(on, { placed: true })
    await start($)
    await post($, [PRISTUP])
    const ui = await $.ui.mount(BAND)
    expect(await ui.find({ key: 'open-pane' })).toBeUndefined()
    await ui.unmount()
  })

  test('it gives way to a survey in the band', async ($, on) => {
    world(on, { placed: false })
    await start($)
    await post($, [PRISTUP])
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, hasSurvey: true } })
    expect(await ui.find({ key: 'open-pane' })).toBeUndefined()
    await ui.unmount()
  })

  test('with nothing waiting there is no row', async ($, on) => {
    world(on, { placed: false })
    await start($)
    const ui = await $.ui.mount(BAND)
    expect(await ui.find({ key: 'open-pane' })).toBeUndefined()
    await ui.unmount()
  })

  test('after a pick it says the picks go with their next message, also with the pane on screen, and can send them alone', async ($, on) => {
    const w = world(on, { placed: true })
    await start($)
    await post($, [PRISTUP, VETVA])
    const pane = await mount($)
    await pane.press({ key: 'opt:web-3-4-vetva:0' })
    expect(await pane.find({ type: 'Text', text: /^Zvoľ možnosti a ak máš komentár, napíš ho a odošli ako normálny prompt\. Vybrané možnosti sa odošlú spolu s ním\.$/ })).toBeDefined()
    await pane.unmount()
    const ui = await $.ui.mount(BAND)
    expect(await ui.find({ type: 'Text', text: /1 vybraná odpoveď pôjde s tvojou ďalšou správou/ })).toBeDefined()
    await ui.press({ key: 'send-now' })
    expect(w.prompts).toHaveLength(1)
    expect(w.prompts[0]?.text).toContain('Odpoveď: Áno')
    await ui.unmount()
  })

  test('the count reads in Slovak for 1, 2–4 and 5+', async () => {
    expect(pickedLine(1)).toBe('1 vybraná odpoveď pôjde s tvojou ďalšou správou')
    expect(pickedLine(2)).toBe('2 vybrané odpovede pôjdu s tvojou ďalšou správou')
    expect(pickedLine(5)).toBe('5 vybraných odpovedí pôjde s tvojou ďalšou správou')
    expect(waitingLine(1)).toBe('1 rozhodnutie čaká na teba')
    expect(waitingLine(3)).toBe('3 rozhodnutia čakajú na teba')
    expect(waitingLine(5)).toBe('5 rozhodnutí čaká na teba')
  })
})

describe('the recommendation', () => {
  test('it is labelled Odporúčam, never twice', async ($, on) => {
    world(on)
    await start($)
    await post($, [
      { ...VETVA, recommendation: 'Áno, teraz: ten istý zoznam v middleware.' },
      { ...MERGE, recommendation: 'Odporúčam: áno, po kľúčoch.' },
    ])
    for (const surface of SURFACES) {
      const ui = await mount($, surface)
      expect(await ui.find({ type: 'Text', text: /^Odporúčam: Áno, teraz: ten istý zoznam v middleware\.$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^Odporúčam: Áno, po kľúčoch\.$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /Odporúčam: Odporúčam/ })).toBeUndefined()
      await ui.unmount()
    }
  })
})

describe('details', () => {
  const DETAIL =
    'Montážnici sa prihlasujú len párkrát do roka a heslá zabudnú. Odkaz na nastavenie hesla znamená, že heslo nikdy nepôjde e-mailom.'

  test('the detail starts folded, opens and folds again on its button, on every surface', async ($, on) => {
    world(on)
    await start($)
    await post($, [{ ...PRISTUP, detail: DETAIL }])
    for (const surface of SURFACES) {
      const ui = await mount($, surface)
      expect(await ui.find({ type: 'Text', text: /párkrát do roka/ })).toBeUndefined()
      expect((await ui.find({ key: 'det:web-6-pristup' }))?.text).toContain('Podrobnosti')
      await ui.press({ key: 'det:web-6-pristup' })
      expect(await ui.find({ type: 'Text', text: /párkrát do roka/ })).toBeDefined()
      expect((await ui.find({ key: 'det:web-6-pristup' }))?.text).toContain('Skryť podrobnosti')
      await ui.press({ key: 'det:web-6-pristup' })
      expect(await ui.find({ type: 'Text', text: /párkrát do roka/ })).toBeUndefined()
      await ui.unmount()
    }
  })

  test('a decision without a detail draws no button', async ($, on) => {
    world(on)
    await start($)
    await post($, [MERGE])
    const ui = await mount($)
    expect(await ui.find({ key: 'det:web-13-merge' })).toBeUndefined()
    await ui.unmount()
  })

  test('a changed detail counts as a changed question and clears their answer', async ($, on) => {
    world(on)
    await start($)
    await post($, [{ ...MERGE, detail: 'Zlúčenie spustí nasadenie na Vercel.' }, PRISTUP])
    const ui = await mount($)
    await ui.press({ key: 'opt:web-13-merge:0' })
    const r = await post($, [{ ...MERGE, detail: 'Zlúčenie spustí nasadenie na Vercel aj migráciu databázy.' }])
    expect(JSON.stringify(r)).toContain('the answer was cleared')
    expect(await sendLabel(ui)).toContain('Odoslať (0/2)')
    await ui.unmount()
  })
})

describe('the cursor', () => {
  // The kit does not move the ring (a $.ui.focus there is refused), so this pins the target the
  // plugin asks for; that the ring really moves was checked by hand in a terminal.
  test('after a pick it goes to the next decision, to Zruš of one without options, after the last one to Send', async () => {
    const shown = [PRISTUP, { id: 'info', title: 'Len na vedomie.' }, VETVA, MERGE] as never
    expect(targetAfterPick(shown, 'web-6-pristup')).toBe('cancel:info')
    expect(targetAfterPick(shown, 'info')).toBe('opt:web-3-4-vetva:0')
    expect(targetAfterPick(shown, 'web-13-merge')).toBe('send')
  })
})

describe('sending', () => {
  test('Odoslať sends the picks word for word as one prompt of the user\'s', async ($, on) => {
    const w = world(on)
    await start($)
    await post($, SAMPLE)
    const ui = await mount($)
    await ui.press({ key: 'opt:web-3-4-vetva:0' })
    await ui.press({ key: 'opt:web-6-pristup:1' })
    expect(await sendLabel(ui)).toContain('Odoslať (2/3)')
    await ui.press({ key: 'send' })

    expect(w.prompts).toHaveLength(1)
    expect(w.prompts[0]?.asUser).toBe(true)
    expect(w.prompts[0]?.text).toBe(
      [
        'Rozhodnutia z panelu',
        '',
        '1. [E-shop] Ako má zákazník po dlhej neaktivite znova získať prístup (#6)? (id: web-6-pristup)',
        '   Odporúčanie: Odporúčam jednorazový odkaz na nastavenie hesla s platnosťou 7 dní.',
        '   Odpoveď: Nové heslo e-mailom',
        '',
        '2. [E-shop] Mám začať opravami #3 a #4 v jednej vetve? (id: web-3-4-vetva)',
        '   Odporúčanie: Odporúčam áno: ten istý zoznam v middleware.',
        '   Odpoveď: Áno',
        '',
        'V paneli ostáva nezodpovedaných: 1 (id: web-13-merge).',
      ].join('\n'),
    )
    // the sent ones left the pane; the unanswered one stays
    expect(await ui.find({ type: 'Text', text: /zákazník/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /PR #13/ })).toBeDefined()
    expect(await sendLabel(ui)).toContain('Odoslať (0/1)')
    await ui.unmount()
  })

  test('two presses of Send at once send one prompt', async ($, on) => {
    const w = world(on)
    await start($)
    await post($, [VETVA, MERGE])
    const ui = await mount($)
    await ui.press({ key: 'opt:web-3-4-vetva:1' })
    // the unanswered decision keeps the Send button drawn for the second press
    await Promise.all([ui.press({ key: 'send' }), ui.press({ key: 'send' })])
    expect(w.prompts).toHaveLength(1)
    expect(w.prompts[0]?.text).toContain('Odpoveď: Nie')
    await ui.unmount()
  })

  test('with nothing answered, send submits nothing and says why', async ($, on) => {
    const w = world(on)
    await start($)
    await post($, SAMPLE)
    const ui = await mount($)
    await ui.press({ key: 'send' })
    expect(w.prompts).toHaveLength(0)
    expect(w.toasts.join(' ')).toContain('Najprv vyber odpoveď')
    expect(await sendLabel(ui)).toContain('Odoslať (0/3)')
    await ui.unmount()
  })

  test('a prompt that does not enter puts the answers back', async ($, on) => {
    const w = world(on, { hold: true })
    await start($)
    await post($, [VETVA, MERGE])
    const ui = await mount($)
    await ui.press({ key: 'opt:web-3-4-vetva:0' })
    const sending = ui.press({ key: 'send' })
    await until(() => w.prompts.length > 0)
    w.release('a hook blocked it')
    await sending
    await until(() => w.toasts.some(t => t.includes('Vrátil som ich do panelu')))
    expect(await sendLabel(ui)).toContain('Odoslať (1/2)')
    await ui.unmount()
  })

  test('while their answer is on its way, the same id cannot be posted again, and a drop puts the answer back', async ($, on) => {
    const w = world(on, { hold: true })
    await start($)
    await post($, [VETVA])
    const ui = await mount($)
    await ui.press({ key: 'opt:web-3-4-vetva:0' })
    // the session is busy, so the prompt waits
    const sending = ui.press({ key: 'send' })
    await until(() => w.prompts.length > 0)
    const r = await post($, [{ ...VETVA, title: 'Mám začať opravami #3 a #4 v jednej vetve, alebo zvlášť?' }])
    expect(JSON.stringify(r)).toContain('the user already answered')
    expect(await ui.find({ type: 'Text', text: /alebo zvlášť/ })).toBeUndefined()
    w.release('Stop stands')
    await sending
    await until(() => w.toasts.some(t => t.includes('Vrátil som ich do panelu')))
    expect(await sendLabel(ui)).toContain('Odoslať (1/1)')
    expect(w.toasts.join(' ')).not.toContain('Nevrátil')
    await ui.unmount()
  })
})

describe('a typed prompt carries the picks', () => {
  test('a pick sends nothing by itself', async ($, on) => {
    const w = world(on)
    await start($)
    await post($, [VETVA])
    const ui = await mount($)
    await ui.press({ key: 'opt:web-3-4-vetva:0' })
    expect(w.prompts).toHaveLength(0)
    expect(await sendLabel(ui)).toContain('Odoslať (1/1)')
    await ui.unmount()
  })

  test('their typed prompt goes out with the picks in front, their text word for word after "Moja správa:"', async ($, on) => {
    const w = world(on)
    await start($)
    await post($, [VETVA, MERGE])
    const ui = await mount($)
    await ui.press({ key: 'opt:web-3-4-vetva:0' })
    await typed($, 'k #3: len middleware — <`x`>\na druhý riadok')
    expect(w.prompts).toHaveLength(1)
    expect(w.prompts[0]?.text).toBe(
      [
        'Rozhodnutia z panelu',
        '',
        '1. [E-shop] Mám začať opravami #3 a #4 v jednej vetve? (id: web-3-4-vetva)',
        '   Odporúčanie: Odporúčam áno: ten istý zoznam v middleware.',
        '   Odpoveď: Áno',
        '',
        'V paneli ostáva nezodpovedaných: 1 (id: web-13-merge).',
        '',
        'Moja správa:',
        'k #3: len middleware — <`x`>',
        'a druhý riadok',
      ].join('\n'),
    )
    // the picked one left the pane, the unanswered one stays, and the session reads it waits
    expect(w.contexts[0]?.join('\n')).toContain('1 question(s) the user has not answered still wait:\n- Mám po tvojich krokoch 1–3 zlúčiť PR #13 a urobiť kontroly po nasadení? (id: web-13-merge)')
    expect(w.contexts[0]?.join('\n')).not.toContain('web-3-4-vetva')
    expect(await ui.find({ type: 'Text', text: /#3 a #4/ })).toBeUndefined()
    expect(await sendLabel(ui)).toContain('Odoslať (0/1)')
    await ui.unmount()
  })

  test('with nothing picked their prompt goes as typed', async ($, on) => {
    const w = world(on)
    await start($)
    await post($, [VETVA])
    await typed($, 'iná vec')
    expect(w.prompts[0]?.text).toBe('iná vec')
  })

  test('a slash command and the plugin\'s own Odoslať prompt are left alone', async ($, on) => {
    expect(isTypedPrompt({ text: '/rozhodni', origin: { kind: 'composer' } })).toBe(false)
    expect(isTypedPrompt({ text: 'x', origin: { kind: 'plugin' } })).toBe(false)
    expect(isTypedPrompt({ text: 'x', origin: { kind: 'task-notification' } })).toBe(false)
    expect(isTypedPrompt({ text: 'x', origin: { kind: 'composer' }, isMeta: true })).toBe(false)
    expect(isTypedPrompt({ text: 'x', origin: { kind: 'composer' } })).toBe(true)
    expect(isTypedPrompt({ text: 'x', origin: { kind: 'bridge' } })).toBe(true)
    const w = world(on)
    await start($)
    await post($, [VETVA])
    const ui = await mount($)
    await ui.press({ key: 'opt:web-3-4-vetva:0' })
    await typed($, '/rozhodni')
    expect(w.prompts.at(-1)?.text).toBe('/rozhodni')
    await ui.press({ key: 'send' })
    expect(w.prompts.at(-1)?.text).not.toContain('Moja správa')
    expect(w.prompts.at(-1)?.text).toContain('Odpoveď: Áno')
    await ui.unmount()
  })

  test('a typed prompt that does not enter puts the picks back', async ($, on) => {
    const w = world(on, { drop: 'a hook blocked it' })
    await start($)
    await post($, [VETVA])
    const ui = await mount($)
    await ui.press({ key: 'opt:web-3-4-vetva:0' })
    await typed($, 'poznámka')
    expect(w.toasts.join(' ')).toContain('Vrátil som ich do panelu')
    expect(await sendLabel(ui)).toContain('Odoslať (1/1)')
    await ui.unmount()
  })

  test('a written-answer question goes with their next typed prompt and leaves the pane, even with nothing picked', async ($, on) => {
    const w = world(on)
    await start($)
    await post($, [MERGE, { ...PRISTUP, ask: 'text', choices: undefined }])
    const ui = await mount($)
    await typed($, 'odkaz na heslo, ale 3 dni')
    expect(w.prompts).toHaveLength(1)
    expect(w.prompts[0]?.text).toBe(
      [
        'Rozhodnutia z panelu',
        '',
        '1. [E-shop] Ako má zákazník po dlhej neaktivite znova získať prístup (#6)? (id: web-6-pristup)',
        '   Odporúčanie: Odporúčam jednorazový odkaz na nastavenie hesla s platnosťou 7 dní.',
        '   Odpoveď: v mojej správe nižšie',
        '',
        'V paneli ostáva nezodpovedaných: 1 (id: web-13-merge).',
        '',
        'Moja správa:',
        'odkaz na heslo, ale 3 dni',
      ].join('\n'),
    )
    expect(await ui.find({ type: 'Text', text: /zákazník/ })).toBeUndefined()
    expect(await sendLabel(ui)).toContain('Odoslať (0/1)')
    await ui.unmount()
  })

  test('a typed prompt that does not enter puts a written-answer question back unanswered', async ($, on) => {
    const w = world(on, { drop: 'a hook blocked it' })
    await start($)
    await post($, [{ ...VETVA, ask: 'text' }])
    const ui = await mount($)
    await typed($, 'fix/3-4')
    expect(w.toasts.join(' ')).toContain('Vrátil som ich do panelu')
    expect(await sendLabel(ui)).toContain('Odoslať (0/1)')
    expect(await ui.find({ type: 'Text', text: /Inú odpoveď napíš v bežnom prompte/ })).toBeDefined()
    await ui.unmount()
  })

  test('the pane has no text field at all', async ($, on) => {
    world(on)
    await start($)
    await post($, [MERGE, { ...VETVA, ask: 'text' }])
    const ui = await mount($)
    expect(await ui.findAll({ type: 'Input' })).toHaveLength(0)
    await ui.unmount()
  })
})

describe('a written-answer question can always be sent', () => {
  test('its OK button takes the recommendation and is sent like any pick', async ($, on) => {
    const w = world(on)
    await start($)
    await post($, [{ ...PRISTUP, ask: 'text', choices: undefined }])
    const ui = await mount($)
    expect(await sendLabel(ui)).toContain('Odoslať (0/1)')
    await ui.press({ key: 'opt:web-6-pristup:0' })
    expect(await ui.find({ type: 'Text', text: /Inú odpoveď napíš v bežnom prompte/ })).toBeUndefined()
    expect(await sendLabel(ui)).toContain('Odoslať (1/1)')
    await ui.press({ key: 'send' })
    expect(w.prompts.at(-1)?.text).toContain(
      '(id: web-6-pristup)\n   Odporúčanie: Odporúčam jednorazový odkaz na nastavenie hesla s platnosťou 7 dní.\n   Odpoveď: OK',
    )
    await ui.unmount()
  })

  test('a written-answer question without a recommendation is refused, so there is never one with nothing to click', async ($, on) => {
    world(on)
    await start($)
    const r = await post($, [{ id: 'cislo', title: 'Aké telefónne číslo servisu má appka ukázať?', ask: 'text' }])
    expect(refused(r)).toBe(true)
    expect(JSON.stringify(r)).toContain('ask \\"text\\" needs a recommendation')
  })
})

describe('Zruš', () => {
  test('any question, a written-answer one and an informing row included, leaves the pane at once and starts no turn', async ($, on) => {
    const w = world(on)
    await start($)
    await post($, [MERGE, { ...VETVA, ask: 'text' }, { id: 'info', title: 'Nasadenie prebehlo.' }])
    const ui = await mount($)
    await ui.press({ key: 'opt:web-13-merge:0' })
    await ui.press({ key: 'cancel:web-13-merge' })
    await ui.press({ key: 'cancel:web-3-4-vetva' })
    expect(await ui.find({ type: 'Text', text: /zlúčiť PR #13/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /#3 a #4/ })).toBeUndefined()
    expect(await sendLabel(ui)).toContain('Odoslať (0/1)')
    expect(w.prompts).toHaveLength(0)
    // their next prompt says they were dropped, the picked-then-dropped one with no answer
    await typed($, 'iná vec')
    expect(w.prompts).toHaveLength(1)
    expect(w.prompts[0]?.text).toBe(
      [
        'Rozhodnutia z panelu',
        '',
        'Zrušené bez odpovede (nezaoberajme sa tým teraz):',
        '- [E-shop] Mám po tvojich krokoch 1–3 zlúčiť PR #13 a urobiť kontroly po nasadení? (id: web-13-merge)',
        '- [E-shop] Mám začať opravami #3 a #4 v jednej vetve? (id: web-3-4-vetva)',
        '',
        'V paneli ostáva nezodpovedaných: 1 (id: info).',
        '',
        'Moja správa:',
        'iná vec',
      ].join('\n'),
    )
    // said once: the prompt after it goes as typed
    await typed($, 'ďalšia vec')
    expect(w.prompts[1]?.text).toBe('ďalšia vec')
    await ui.press({ key: 'cancel:info' })
    expect(w.prompts).toHaveLength(2)
    expect(w.closes).toEqual(['rozhodni'])
    await ui.unmount()
  })

  test('a drop rides with Odoslať too', async ($, on) => {
    const w = world(on)
    await start($)
    await post($, [VETVA, MERGE])
    const ui = await mount($)
    await ui.press({ key: 'cancel:web-3-4-vetva' })
    await ui.press({ key: 'opt:web-13-merge:0' })
    await ui.press({ key: 'send' })
    expect(w.prompts.at(-1)?.text).toContain('(nezaoberajme sa tým teraz):\n- [E-shop] Mám začať opravami #3 a #4 v jednej vetve? (id: web-3-4-vetva)')
    expect(w.prompts.at(-1)?.text).toContain('Odpoveď: OK')
    await ui.unmount()
  })

  test('a prompt that does not enter keeps the drop for the next one, and says nothing of lost answers', async ($, on) => {
    const w = world(on, { hold: true })
    await start($)
    await post($, [VETVA, MERGE])
    const ui = await mount($)
    await ui.press({ key: 'cancel:web-3-4-vetva' })
    const first = typed($, 'poznámka')
    await until(() => w.prompts.length === 1)
    w.release('a hook blocked it')
    await first
    expect(w.toasts).toHaveLength(0)
    const second = typed($, 'znova')
    await until(() => w.prompts.length === 2)
    w.release()
    await second
    expect(w.prompts[1]?.text).toContain('(id: web-3-4-vetva)')
    expect(w.prompts[1]?.text).toContain('Moja správa:\nznova')
    await ui.unmount()
  })

  test('a later post of a dropped id is skipped and said so; resolving it is not refused', async ($, on) => {
    world(on)
    await start($)
    await post($, [VETVA])
    const ui = await mount($)
    await ui.press({ key: 'cancel:web-3-4-vetva' })
    const again = await post($, [VETVA, MERGE])
    expect(JSON.stringify(again)).toContain('the user dropped these as no longer relevant; do not post them again: web-3-4-vetva')
    expect(JSON.stringify(again)).toContain('1 open in the pane: web-13-merge')
    const r = await resolve($, ['web-3-4-vetva'])
    expect(refused(r)).toBe(false)
    expect(JSON.stringify(r)).toContain('Already gone, the user dropped them: web-3-4-vetva')
    await ui.unmount()
  })
})

describe('questions their message made moot', () => {
  test('their prompt goes as typed, and the session alone reads which questions wait and that it may resolve them', async ($, on) => {
    const w = world(on)
    await start($)
    await post($, [VETVA, MERGE])
    await typed($, 'nechaj to, robíme to inak')
    expect(w.prompts[0]?.text).toBe('nechaj to, robíme to inak')
    const note = w.contexts[0]?.join('\n') ?? ''
    expect(note).toContain('2 question(s) the user has not answered still wait')
    expect(note).toContain('(id: web-3-4-vetva)')
    expect(note).toContain('(id: web-13-merge)')
    expect(note).toContain('mcp__rozhodni__resolve')
  })

  test('with nothing waiting the session reads no note', async ($, on) => {
    const w = world(on)
    await start($)
    await typed($, 'ahoj')
    expect(w.contexts[0]).toBeUndefined()
  })
})

describe('the empty pane closes', () => {
  test('also where the pane list does not name it (the desktop app)', async ($, on) => {
    const w = world(on, { unlisted: true, surfaces: ['desktop'] })
    await $.session.start({ cwd: '/', surface: null, isInteractive: false })
    await post($, [VETVA, MERGE])
    const ui = await mount($, 'desktop')
    await ui.press({ key: 'opt:web-3-4-vetva:0' })
    await ui.press({ key: 'opt:web-13-merge:0' })
    await ui.press({ key: 'send' })
    expect(w.prompts).toHaveLength(1)
    expect(w.closes).toEqual(['rozhodni'])
    await ui.unmount()
  })

  test('Odoslať that sends the last decision closes the pane; one still waiting keeps it open', async ($, on) => {
    const w = world(on)
    await start($)
    await post($, [VETVA, MERGE])
    const ui = await mount($)
    await ui.press({ key: 'opt:web-3-4-vetva:0' })
    await ui.press({ key: 'send' })
    expect(w.closes).toHaveLength(0)
    await ui.press({ key: 'opt:web-13-merge:0' })
    await ui.press({ key: 'send' })
    expect(w.closes).toEqual(['rozhodni'])
    await ui.unmount()
  })

  test('a typed prompt that takes the last decision closes the pane, and the next post opens it again', async ($, on) => {
    const w = world(on)
    await start($)
    await post($, [{ ...VETVA, ask: 'text' }])
    await typed($, 'fix/3-4')
    await until(() => w.closes.length === 1)
    const before = w.opens.length
    await post($, [MERGE])
    expect(w.opens.length).toBe(before + 1)
  })

  test('resolving the last decision closes the pane, resolving one of two does not', async ($, on) => {
    const w = world(on)
    await start($)
    await post($, [VETVA, MERGE])
    await resolve($, ['web-3-4-vetva'])
    expect(w.closes).toHaveLength(0)
    await resolve($, ['web-13-merge'])
    expect(w.closes).toEqual(['rozhodni'])
  })
})

describe('resolving', () => {
  test('resolve removes open decisions by id, names the ids it did not find and lists what stays', async ($, on) => {
    world(on)
    await start($)
    await post($, SAMPLE)
    const r = await resolve($, ['web-13-merge', 'uz-poslane'])
    expect(refused(r)).toBe(false)
    expect(JSON.stringify(r)).toContain('Removed 1: web-13-merge')
    expect(JSON.stringify(r)).toContain('uz-poslane')
    expect(JSON.stringify(r)).toContain('2 open in the pane: web-6-pristup, web-3-4-vetva')
    const ui = await mount($)
    expect(await ui.find({ type: 'Text', text: /PR #13/ })).toBeUndefined()
    expect(await sendLabel(ui)).toContain('Odoslať (0/2)')
    await ui.unmount()
  })

  test('resolve of an id no longer open is no error, names the open ones, and changes nothing; no id at all is refused', async ($, on) => {
    world(on)
    await start($)
    await post($, SAMPLE)
    const r = await resolve($, ['nikdy'])
    expect(refused(r)).toBe(false)
    expect(JSON.stringify(r)).toContain('Nothing removed, none of these is open in the pane')
    expect(JSON.stringify(r)).toContain('3 open in the pane: web-6-pristup, web-3-4-vetva, web-13-merge')
    for (const ids of [[], ['  ']]) expect(refused(await resolve($, ids))).toBe(true)
    const ui = await mount($)
    expect(await sendLabel(ui)).toContain('Odoslať (0/3)')
    await ui.unmount()
  })
})
