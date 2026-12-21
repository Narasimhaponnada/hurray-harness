// hh hook stop / hh hook prompt: questions an agent asks in plain chat text, put on the Decisions tab.
// Many agents end a reply with a question ("Should I merge it?") instead of using the question dialog,
// so no tool hook sees it. On Stop, the hook reads the reply that just ended; when it ends with a
// question, the hub shows it as a decision, with the recommendation the reply gives, answered in that
// session. When the person replies in the session (UserPromptSubmit), the decision closes.
// Both hooks only post to the local hub and return at once: they never block the agent.

import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { openTitles } from './askhook.js'
import { isRelay } from './shared/recommend.js'
import { memberLabel, memberOf } from './shared/team.js'

type Json = Record<string, any>

const strip = (s: string) =>
  s.replace(/\*\*|__|`/g, '').replace(/^\s*(?:[-*>]|\d+\.)\s+/gm, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim()

export interface ChatQuestion {
  question: string
  recommendation?: string
  why?: string
}

// The question a reply ends with, the recommendation it makes and the context before it; undefined when
// the reply does not end by asking something.
export function chatQuestion(text: string): ChatQuestion | undefined {
  const paras = text.replace(/```[\s\S]*?```/g, ' ').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
  const last = paras.at(-1)
  if (!last) return undefined
  const plain = strip(last)
  if (!/\?\s*$/.test(plain)) return undefined
  // The last sentence that asks; a question can follow a statement in the same paragraph.
  const sentences = plain.split(/(?<=[.!?])\s+(?=[A-Z"'(])/)
  const question = sentences.at(-1)!.trim()
  if (question.length < 8) return undefined
  const before = paras.slice(0, -1).map(strip)
  const rec = [...before, plain].reverse()
    .flatMap((p) => p.split(/(?<=[.!?])\s+(?=[A-Z"'(])/))
    .find((s) => /\b(recommend|recommended|recommendation|my pick|i suggest|i'd go with|i would go with)\b/i.test(s) && !s.trim().endsWith('?'))
  const why = before.at(-1)
  return {
    question: question.slice(0, 300),
    recommendation: rec ? rec.trim().slice(0, 500) : undefined,
    why: why && why !== rec ? why.slice(0, 500) : undefined,
  }
}

// The newest assistant reply in a Claude Code transcript (JSON lines), read from the end of the file.
export function lastReply(path: string, maxBytes = 512 * 1024): string | undefined {
  let fd: number | undefined
  try {
    const size = statSync(path).size
    const len = Math.min(size, maxBytes)
    const buf = Buffer.alloc(len)
    fd = openSync(path, 'r')
    readSync(fd, buf, 0, len, size - len)
    const lines = buf.toString('utf8').split('\n')
    const texts: string[] = []
    // The reply that just ended: the assistant text blocks after the person's last message.
    for (let i = lines.length - 1; i >= 0; i--) {
      let e: Json
      try { e = JSON.parse(lines[i]!) as Json } catch { continue }
      const content = e.message?.content
      if (e.type === 'user') {
        const isToolResult = Array.isArray(content) && content.some((c: Json) => c?.type === 'tool_result')
        if (!isToolResult && !e.isMeta) break
        continue
      }
      if (e.type !== 'assistant' || !Array.isArray(content)) continue
      const t = content.filter((c: Json) => c?.type === 'text' && typeof c.text === 'string').map((c: Json) => c.text as string).join('\n')
      if (t.trim()) { texts.unshift(t); if (texts.length >= 1) break }
    }
    return texts.join('\n\n') || undefined
  } catch {
    return undefined
  } finally {
    if (fd != null) closeSync(fd)
  }
}

// Who asked, in words a person recognises: the team member from the worktree tag, else the folder.
export function sessionPlace(cwd: string | undefined, session: string | undefined): string {
  const who = cwd ? memberOf(cwd) : undefined
  const folder = cwd?.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1)
  const name = who ? memberLabel(who.key).label + (who.helper ? ' (helper ' + who.helper.slice(-1) + ')' : '') : folder ?? 'a Claude Code session'
  return `${name}${who && folder ? ' · ' + folder : ''}${session ? ' · session ' + session.slice(0, 8) : ''}`
}

export const chatDecisionId = (session: string) => 'chat-' + session.replace(/[^\w-]/g, '').slice(0, 60)

// The events one Stop hook sends: open (or replace) the session's chat question, or close it.
export function stopEvents(hook: Json, reply: string | undefined): Json[] {
  const session = typeof hook.session_id === 'string' ? hook.session_id : undefined
  if (!session) return []
  const id = chatDecisionId(session)
  const ts = new Date().toISOString()
  const cwd = typeof hook.cwd === 'string' ? hook.cwd : undefined
  const q = reply ? chatQuestion(reply) : undefined
  if (!q) return [{ v: 1, ts, kind: 'decision.close', source: 'claude-code', session, decision: { id, title: 'chat question' } }]
  return [{
    v: 1, ts, kind: 'decision.open', source: 'claude-code', session, cwd,
    decision: { id, title: q.question, why: q.why, recommendation: q.recommendation, answerIn: sessionPlace(cwd, session).slice(0, 120) },
  }]
}

export function promptEvents(hook: Json): Json[] {
  const session = typeof hook.session_id === 'string' ? hook.session_id : undefined
  if (!session) return []
  return [{ v: 1, ts: new Date().toISOString(), kind: 'decision.close', source: 'claude-code', session, decision: { id: chatDecisionId(session), title: 'chat question' } }]
}

export async function runChatHook(kind: 'stop' | 'prompt', text: string, port: number): Promise<void> {
  let hook: Json
  try { hook = JSON.parse(text) as Json } catch { return }
  if (hook.stop_hook_active) return
  const reply = kind === 'stop'
    ? (typeof hook.last_assistant_message === 'string' ? hook.last_assistant_message : typeof hook.transcript_path === 'string' ? lastReply(hook.transcript_path) : undefined)
    : undefined
  let events = kind === 'stop' ? stopEvents(hook, reply) : promptEvents(hook)
  if (!events.length) return
  // A reply that repeats an open decision is the decision watcher relaying it: do not open it again.
  if (reply && events[0]!.kind === 'decision.open') {
    const titles = await openTitles(`http://127.0.0.1:${port}`, events[0]!.decision.id)
    if (!titles) return
    if (isRelay(reply, titles)) events = []
  }
  if (!events.length) return
  try {
    await fetch(`http://127.0.0.1:${port}/api/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(events), signal: AbortSignal.timeout(800) })
  } catch { /* no hub */ }
}
