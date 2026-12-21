import { isRelay } from './shared/recommend.js'

// hh hook ask: a Claude Code PreToolUse hook on AskUserQuestion. Each question an agent asks becomes a
// decision in the hub, with the option the agent marked "(Recommended)" as its recommendation, so the
// person can answer from the dashboard's Decisions tab, Teams or their phone. The answer goes back to
// Claude Code as the tool's `answers`, and the terminal dialog is skipped. When nobody answers in time,
// or the hub is not running, the hook steps aside and the question shows in the terminal as usual.

type Json = Record<string, any>

export interface AskQuestion {
  question: string
  header?: string
  multiSelect?: boolean
  options: { label: string; description?: string }[]
}

export interface MirroredDecision {
  id: string
  question: string // the question text, the key Claude Code expects in `answers`
  labelOf: Record<string, string> // the option shown in the hub → the label Claude Code offered
  event: Json // the decision.open event to post
}

const RECOMMENDED = /\s*\((recommended)\)\s*$/i
const clean = (label: string) => label.replace(RECOMMENDED, '').trim()

// The decisions to open for one AskUserQuestion call, or none when the payload is not one.
export function mirrorQuestions(hook: unknown): MirroredDecision[] {
  if (!hook || typeof hook !== 'object') return []
  const h = hook as Json
  if (h.tool_name !== 'AskUserQuestion') return []
  const qs: AskQuestion[] = Array.isArray(h.tool_input?.questions) ? h.tool_input.questions : []
  const call = String(h.tool_use_id ?? h.session_id ?? Date.now().toString(36)).replace(/[^\w-]/g, '').slice(-24)
  return qs
    .filter((q) => typeof q?.question === 'string' && Array.isArray(q.options) && q.options.length)
    .map((q, i) => {
      const labelOf: Record<string, string> = {}
      for (const o of q.options) if (typeof o?.label === 'string') labelOf[clean(o.label)] = o.label
      const options = Object.keys(labelOf)
      const rec = q.options.find((o) => RECOMMENDED.test(o.label ?? ''))
      const why = [
        q.header,
        ...q.options.filter((o) => o.description).map((o) => `${clean(o.label)}: ${o.description}`),
        q.multiSelect ? 'Several may apply; pick the one that matters most here, or answer in the terminal.' : undefined,
      ].filter(Boolean).join('\n')
      const id = `cc-${call}-${i + 1}`
      return {
        id,
        question: q.question,
        labelOf,
        event: {
          v: 1, ts: new Date().toISOString(), kind: 'decision.open', source: 'claude-code',
          session: typeof h.session_id === 'string' ? h.session_id.slice(0, 120) : undefined,
          cwd: typeof h.cwd === 'string' ? h.cwd : undefined,
          decision: { id, title: q.question.slice(0, 300), why: why.slice(0, 1500) || undefined, recommendation: rec ? clean(rec.label) : undefined, options },
        },
      }
    })
}

// The hook's answer to Claude Code once every question has a choice.
export function hookAnswer(toolInput: Json, mirrored: MirroredDecision[], choices: Record<string, string>): Json {
  const answers: Record<string, string> = {}
  for (const m of mirrored) {
    const c = choices[m.id]
    if (c != null) answers[m.question] = m.labelOf[c] ?? c
  }
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      permissionDecisionReason: 'Answered on the hurray-harness dashboard',
      updatedInput: { ...toolInput, answers },
    },
  }
}

// How long to wait for an answer from the hub before the terminal asks: HH_ASK_WAIT seconds, 0 turns
// the mirroring off. Keep it below the hook's own timeout in hooks.json.
export function askWaitSeconds(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.HH_ASK_WAIT
  if (raw == null || raw === '') return 300
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 3000) : 300
}

// The titles of the decisions open on the hub, or undefined when no hub answers.
export async function openTitles(base: string, except?: string): Promise<string[] | undefined> {
  try {
    const r = await fetch(base + '/api/state', { signal: AbortSignal.timeout(1500) })
    const s = (await r.json()) as { live?: { decisions?: { id: string; title: string }[] } }
    return (s.live?.decisions ?? []).filter((d) => d.id !== except).map((d) => d.title)
  } catch {
    return undefined
  }
}

export async function runAskHook(text: string, port: number, out: (s: string) => void): Promise<void> {
  const wait = askWaitSeconds()
  if (!wait) return
  let hook: Json
  try { hook = JSON.parse(text) as Json } catch { return }
  const base = `http://127.0.0.1:${port}`
  // A question that repeats an open decision is a relay (the decision watcher asking on the phone):
  // leave it to the terminal, or the decision would come back as a new one.
  const titles = await openTitles(base)
  if (!titles) return // no hub: the terminal asks
  const mirrored = mirrorQuestions(hook).filter((m) => !isRelay(m.question, titles))
  if (!mirrored.length) return
  const post = (path: string, body: unknown) =>
    fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(2000) })
  try {
    const r = await post('/api/events', mirrored.map((m) => m.event))
    if (!r.ok) return
  } catch { return } // no hub: the terminal asks

  const choices: Record<string, string> = {}
  const closeOpen = async () => {
    const open = mirrored.filter((m) => choices[m.id] == null)
    if (!open.length) return
    const ts = new Date().toISOString()
    try { await post('/api/events', open.map((m) => ({ v: 1, ts, kind: 'decision.close', source: 'claude-code', decision: { id: m.id, title: m.question.slice(0, 300) } }))) } catch { /* hub gone */ }
  }
  // Interrupted (Esc in Claude Code, or the hook's timeout): take the questions off the dashboard.
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.once(sig, () => void closeOpen().finally(() => process.exit(0)))

  const until = Date.now() + wait * 1000
  while (Date.now() < until) {
    for (const m of mirrored) {
      if (choices[m.id] != null) continue
      try {
        const r = await fetch(`${base}/api/decisions/${encodeURIComponent(m.id)}`, { signal: AbortSignal.timeout(2000) })
        const b = (await r.json()) as { status: string; choice?: string }
        if (b.status === 'answered' && b.choice) choices[m.id] = b.choice
        else if (b.status === 'unknown') { await closeOpen(); return } // closed elsewhere: the terminal asks
      } catch { /* the hub may restart; keep waiting */ }
    }
    if (mirrored.every((m) => choices[m.id] != null)) {
      out(JSON.stringify(hookAnswer(hook.tool_input ?? {}, mirrored, choices)) + '\n')
      return
    }
    await new Promise((r) => setTimeout(r, 1500))
  }
  await closeOpen()
}
