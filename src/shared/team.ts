import type { ActivityItem, ChangeRequest, Snapshot, TicketRow, Worktree } from './types.js'

// The Team tab: who works on what. A team member is read from the tag at the end of a worktree's
// folder name, the convention team-mode harnesses use (feat-42-login-dev1, docs-7-notes-qa, ...): dev1,
// dev2, qa, lead, and a trailing letter for a helper agent that member started (dev1a, dev1b). Work with
// no tagged worktree is grouped by the agent role a harness reported, or as Other work.

export type MemberStatus = 'working' | 'waiting' | 'idle'

export interface TeamItem {
  key: string
  ticket?: number
  title?: string
  url?: string
  branch?: string
  helper?: string // dev1a: a helper agent of the member
  helpers?: string[] // every helper on this ticket, once lines are merged
  worktrees?: number // how many worktrees this ticket has, when more than one
  status: MemberStatus
  doing?: string
  at?: string // the latest sign of work: agent activity, a commit or the PR moving
  pr?: Pick<ChangeRequest, 'number' | 'url' | 'checks' | 'draft'>
}

export interface TeamMember {
  key: string // dev1, qa, lead, a role, or other
  label: string
  role: string
  status: MemberStatus
  items: TeamItem[]
  helpers: string[]
  at?: string
  doing?: string
  tickets: number[]
}

export interface Team {
  members: TeamMember[]
  quiet: string[] // members with worktrees but nothing in the window
  counts: Record<MemberStatus, number>
}

export const WORKING_MS = 10 * 60_000 // activity this recent means the member is at it now
export const WINDOW_MS = 6 * 3_600_000 // older work drops off the tab
const STATUS_ORDER: Record<MemberStatus, number> = { waiting: 0, working: 1, idle: 2 }

const TAG = /-(lead|qa|dev)(\d*)([a-z]?)$/i

export function memberOf(path: string): { key: string; helper?: string } | undefined {
  const folder = path.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) ?? ''
  const m = TAG.exec(folder)
  if (!m) return undefined
  const key = (m[1]! + m[2]!).toLowerCase()
  return { key, helper: m[3] ? key + m[3].toLowerCase() : undefined }
}

export function memberLabel(key: string): { label: string; role: string } {
  const m = /^(lead|qa|dev)(\d*)$/.exec(key)
  if (!m) return key === 'other' ? { label: 'Other work', role: 'no team tag' } : { label: key, role: 'agent role' }
  const role = m[1] === 'dev' ? 'developer' : m[1] === 'qa' ? 'QA' : 'lead'
  const name = m[1] === 'dev' ? 'Dev' : m[1] === 'qa' ? 'QA' : 'Lead'
  return { label: m[2] ? `${name} ${m[2]}` : name, role }
}

const latest = (...ts: (string | undefined)[]) => ts.filter((t): t is string => !!t).sort().at(-1)
const builder = (r: TicketRow) => Object.values(r.steps).find((s) => s.agent && s.agent.role !== 'coordinator')?.agent?.role

export function buildTeam(s: Snapshot, now = Date.now()): Team {
  const tracker = s.trackers[0]
  const issue = new Map((tracker?.items ?? []).map((i) => [i.number, i]))
  const changes = s.trackers.flatMap((t) => t.changes)
  const waitingTickets = new Set(s.live.decisions.map((d) => d.ticket).filter((t): t is number => t != null))
  const rowsByTicket = new Map<number, TicketRow>()
  for (const r of s.live.rows) if (!r.finished) rowsByTicket.set(r.ticket, r)

  const members = new Map<string, TeamMember>()
  const seenTags = new Set<string>()
  const covered = new Set<number>()
  const ownerOf = new Map<number, { key: string; helper?: string }>() // from every tagged worktree, merged or not

  const item = (key: string, wt: Worktree | undefined, row: TicketRow | undefined, helper?: string): TeamItem | undefined => {
    const ticket = wt?.ticket ?? row?.ticket
    const pr = changes.find((c) => (wt && c.head === wt.branch) || (ticket != null && c.ticket === ticket && c.state === 'open'))
    if (pr?.state === 'merged' || pr?.state === 'closed') return undefined
    const step = row?.current ? row.steps[row.current] : undefined
    // A derived row's step has startedAt only while tool hooks saw an agent on it; then updatedAt is real work.
    const agentAt = row && (!row.derived || step?.startedAt) ? row.updatedAt : undefined
    const at = latest(agentAt, wt?.lastCommitAt, pr?.updatedAt)
    if (!at || now - Date.parse(at) > WINDOW_MS) return undefined
    const doing = step?.detail
    const waiting = (ticket != null && waitingTickets.has(ticket)) || step?.status === 'blocked' || /^waiting for you/i.test(doing ?? '')
    const stopped = /^(agent stopped|subagent finished)/i.test(doing ?? '')
    const working = !stopped && (!!agentAt && now - Date.parse(agentAt) < WORKING_MS) || step?.status === 'running' && !row?.derived
    const i = ticket != null ? issue.get(ticket) : undefined
    return {
      key, ticket, title: i?.title ?? row?.title, url: i?.url, branch: wt?.branch ?? row?.branch, helper,
      status: waiting ? 'waiting' : working ? 'working' : 'idle', doing, at,
      pr: pr ? { number: pr.number, url: pr.url, checks: pr.checks, draft: pr.draft } : undefined,
    }
  }

  const add = (key: string, it: TeamItem) => {
    let m = members.get(key)
    if (!m) {
      m = { key, ...memberLabel(key), status: 'idle', items: [], helpers: [], tickets: [] }
      members.set(key, m)
    }
    m.items.push(it)
    if (it.helper && !m.helpers.includes(it.helper)) m.helpers.push(it.helper)
    if (it.ticket != null && !m.tickets.includes(it.ticket)) m.tickets.push(it.ticket)
  }

  for (const g of s.git) {
    for (const wt of g.worktrees) {
      const who = memberOf(wt.path)
      if (!who) continue
      seenTags.add(who.key)
      if (wt.ticket != null && !ownerOf.has(wt.ticket)) ownerOf.set(wt.ticket, who)
      const row = (wt.ticket != null ? rowsByTicket.get(wt.ticket) : undefined) ?? s.live.rows.find((r) => !r.finished && r.branch === wt.branch)
      const it = item(wt.path, wt, row, who.helper)
      if (!it) continue
      if (it.ticket != null) covered.add(it.ticket)
      add(who.key, it)
    }
  }
  for (const r of s.live.rows) {
    if (r.finished || covered.has(r.ticket)) continue
    // A ticket whose worktree PR merged can still have an agent closing it: it stays with its owner.
    const owner = ownerOf.get(r.ticket)
    const it = item('row:' + r.key, undefined, r, owner?.helper)
    const role = builder(r)
    if (it) add(owner?.key ?? (role && role !== 'general-purpose' ? role : 'other'), it)
  }

  const counts: Record<MemberStatus, number> = { working: 0, waiting: 0, idle: 0 }
  for (const m of members.values()) {
    // One line per ticket: several worktrees (or helpers) on one ticket show as its most urgent one.
    const byTicket = new Map<string, TeamItem>()
    for (const it of m.items.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || (b.at ?? '').localeCompare(a.at ?? ''))) {
      const k = it.ticket != null ? '#' + it.ticket : it.key
      const kept = byTicket.get(k)
      if (!kept) byTicket.set(k, { ...it, helpers: it.helper ? [it.helper] : [] })
      else {
        if (it.helper && !kept.helpers!.includes(it.helper)) kept.helpers!.push(it.helper)
        kept.pr ??= it.pr
        kept.worktrees = (kept.worktrees ?? 1) + 1
      }
    }
    m.items = [...byTicket.values()]
    m.items.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || (b.at ?? '').localeCompare(a.at ?? ''))
    m.status = m.items[0]?.status ?? 'idle'
    m.at = latest(...m.items.map((i) => i.at))
    m.doing = m.items.find((i) => i.doing && i.status !== 'idle')?.doing
    m.helpers.sort()
    counts[m.status]++
  }
  const list = [...members.values()].sort((a, b) =>
    STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || (a.key === 'other' ? 1 : 0) - (b.key === 'other' ? 1 : 0) || a.key.localeCompare(b.key, undefined, { numeric: true }))
  const quiet = [...seenTags].filter((k) => !members.has(k)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((k) => memberLabel(k).label)
  return { members: list, quiet, counts }
}

// The activity lines that belong to one member: on their tickets, or in a session that worked on them.
export function memberActivity(items: ActivityItem[], m: TeamMember): ActivityItem[] {
  const sessions = new Set(items.filter((a) => a.ticket != null && m.tickets.includes(a.ticket)).map((a) => a.session).filter(Boolean))
  return items.filter((a) => (a.ticket != null && m.tickets.includes(a.ticket)) || (a.session && sessions.has(a.session)))
}
