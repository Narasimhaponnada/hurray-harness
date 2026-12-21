import { describe, expect, it } from 'vitest'
import { buildTeam, memberLabel, memberOf } from '../src/shared/team.js'
import type { Snapshot, TicketRow, Worktree } from '../src/shared/types.js'

const now = Date.parse('2026-12-21T12:00:00Z')
const min = (m: number) => new Date(now - m * 60_000).toISOString()
const wt = (path: string, ticket: number, lastCommitAt = min(120)): Worktree => ({ path, branch: 'b/' + path.split('/').at(-1), head: 'x', ticket, ahead: 1, behind: 0, dirty: false, lastCommitAt })
const row = (ticket: number, at: string, detail = 'Editing a.rs'): TicketRow => ({
  key: 'r' + ticket, derived: true, ticket, kind: 'dev', current: 'code', updatedAt: at, finished: false,
  steps: { code: { step: 'code', status: 'running', files: [], attempt: 1, detail, startedAt: at, agent: { role: 'general-purpose' } } },
})
const snap = (worktrees: Worktree[], rows: TicketRow[], decisions: Snapshot['live']['decisions'] = []): Snapshot => ({
  live: { runs: [], rows, segments: [], decisions, answered: [], phases: [], agents: [], activity: [], updatedAt: min(0) },
  trackers: [], git: [{ repoPath: '/r', base: 'origin/develop', worktrees, fetchedAt: min(0) }],
})

describe('team', () => {
  it('reads the member and helper from the worktree tag', () => {
    expect(memberOf('/r/.claude/worktrees/feat-42-login-dev1')).toEqual({ key: 'dev1', helper: undefined })
    expect(memberOf('/r/.claude/worktrees/feat-42-login-dev1c')).toEqual({ key: 'dev1', helper: 'dev1c' })
    expect(memberOf('/r/.claude/worktrees/docs-7-notes-qa')).toEqual({ key: 'qa', helper: undefined })
    expect(memberOf('/r/RelataDB')).toBeUndefined()
    expect(memberLabel('dev2')).toEqual({ label: 'Dev 2', role: 'developer' })
  })

  it('marks working, waiting and idle, and drops old work', () => {
    const t = buildTeam(snap(
      [wt('/w/a-1-x-dev1a', 1), wt('/w/a-2-y-qa', 2), wt('/w/a-3-z-dev2', 3), wt('/w/a-4-old-lead', 4, min(60 * 9))],
      [row(1, min(2)), row(2, min(3))],
      [{ id: 'd', title: 'Pick', openedAt: min(1), source: 'cli', ticket: 2 }],
    ), now)
    const by = Object.fromEntries(t.members.map((m) => [m.key, m]))
    expect(by.dev1!.status).toBe('working')
    expect(by.dev1!.helpers).toEqual(['dev1a'])
    expect(by.qa!.status).toBe('waiting')
    expect(by.dev2!.status).toBe('idle')
    expect(by.lead).toBeUndefined()
    expect(t.quiet).toEqual(['Lead'])
    expect(t.members[0]!.key).toBe('qa') // waiting first
    expect(t.counts).toEqual({ working: 1, waiting: 1, idle: 1 })
  })
})
