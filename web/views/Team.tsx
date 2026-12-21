import { useState } from 'react'
import type { ActivityItem, Snapshot } from '../../src/shared/types.js'
import { buildTeam, memberActivity, type MemberStatus, type TeamMember } from '../../src/shared/team.js'
import { Activity } from './Activity.js'
import { ago } from '../lib.js'

const STATUS_TEXT: Record<MemberStatus, string> = { working: 'Working', waiting: 'Waiting on you', idle: 'Idle' }

// One small animated icon per status. The motion stops for people who ask for reduced motion.
export function StatusIcon({ status, size = 20 }: { status: MemberStatus; size?: number }) {
  const label = STATUS_TEXT[status]
  if (status === 'working') {
    return (
      <svg className="si si-working" width={size} height={size} viewBox="0 0 20 20" role="img" aria-label={label}>
        <circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.5" />
        <path className="si-spin" d="M10 2.5 A7.5 7.5 0 0 1 17.5 10" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
        <circle className="si-beat" cx="10" cy="10" r="2.5" fill="currentColor" />
      </svg>
    )
  }
  if (status === 'waiting') {
    return (
      <svg className="si si-waiting" width={size} height={size} viewBox="0 0 20 20" role="img" aria-label={label}>
        <g className="si-flip">
          <path d="M5 2.5h10M5 17.5h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <path d="M6.5 3c0 4 7 4 7 7s-7 3-7 7M13.5 3c0 4-7 4-7 7s7 3 7 7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M8 15.5h4l-2-2.2z" fill="currentColor" />
        </g>
      </svg>
    )
  }
  return (
    <svg className="si si-idle" width={size} height={size} viewBox="0 0 20 20" role="img" aria-label={label}>
      <path d="M11 4.5a6 6 0 1 0 4.5 9.6A5 5 0 0 1 11 4.5z" fill="currentColor" fillOpacity="0.85" />
      <text className="si-z" x="14" y="7" fontSize="6" fontWeight="700" fill="currentColor">z</text>
      <text className="si-z si-z2" x="16.5" y="4.5" fontSize="4.5" fontWeight="700" fill="currentColor">z</text>
    </svg>
  )
}

export function Team({ snap }: { snap: Snapshot }) {
  const team = buildTeam(snap)
  const [picked, setPicked] = useState<string>()
  const member = team.members.find((m) => m.key === picked)
  const feed: ActivityItem[] = member ? memberActivity(snap.live.activity, member) : snap.live.activity

  return (
    <div>
      <section className="section">
        <header>
          <h2>Team</h2>
          <span className="hint">who works on what · read from each worktree's tag (dev1, qa, lead; dev1a is a helper of dev1) · last 6 hours</span>
          <div className="right team-counts">
            {(['waiting', 'working', 'idle'] as const).map((st) => (
              <span key={st} className={'tc tc-' + st}><StatusIcon status={st} size={16} /> {team.counts[st]} {STATUS_TEXT[st].toLowerCase()}</span>
            ))}
          </div>
        </header>
        {!team.members.length && <p className="empty-note">Nobody has worked in the last 6 hours. Members appear here from worktrees named with a team tag, such as feat-42-login-dev1.</p>}
        <div className="members">
          {team.members.map((m) => <MemberCard key={m.key} m={m} on={m.key === picked} onPick={() => setPicked(m.key === picked ? undefined : m.key)} />)}
        </div>
        {team.quiet.length > 0 && <p className="muted" style={{ fontSize: 12, margin: '10px 0 0' }}>Not active in the last 6 hours: {team.quiet.join(', ')}</p>}
      </section>

      <section className="section">
        <header>
          <h2>Activity{member ? ' · ' + member.label : ''}</h2>
          <span className="hint">from Claude Code and Cursor hooks{member ? '' : ' · click a member to filter'}</span>
          {member && <div className="right"><button onClick={() => setPicked(undefined)}>Show everyone</button></div>}
        </header>
        <Activity items={feed} tall />
      </section>
    </div>
  )
}

function MemberCard({ m, on, onPick }: { m: TeamMember; on: boolean; onPick: () => void }) {
  const [open, setOpen] = useState(false)
  const shown = open ? m.items : m.items.slice(0, 4)
  return (
    <article className={'member m-' + m.status + (on ? ' on' : '')}>
      <button className="mhead" onClick={onPick} aria-pressed={on} title="Show this member's activity">
        <StatusIcon status={m.status} size={26} />
        <span className="mname"><b>{m.label}</b><span>{m.role}{m.helpers.length ? ` · helpers ${m.helpers.map((h) => h.slice(-1)).join(', ')}` : ''}</span></span>
        <span className="mstate"><b>{STATUS_TEXT[m.status]}</b><span>{m.at ? ago(m.at) + ' ago' : ''}</span></span>
      </button>
      {m.doing && <p className="mdoing" title={m.doing}>{m.doing}</p>}
      <ul className="mitems">
        {shown.map((i) => (
          <li key={i.key}>
            <StatusIcon status={i.status} size={14} />
            <span className="mt" title={i.title ?? i.branch}>
              {i.ticket != null ? (i.url ? <a href={i.url} target="_blank" rel="noreferrer">#{i.ticket}</a> : '#' + i.ticket) : <span className="mono">{i.branch}</span>}
              {i.title && <> {i.title}</>}
            </span>
            {!!i.helpers?.length && <span className="tag s-waiting" title={'helper agents ' + i.helpers.join(', ')}>{i.helpers.map((h) => h.slice(-1)).join(' ')}</span>}
            {i.worktrees && <span className="muted" title="worktrees on this ticket">{i.worktrees} trees</span>}
            {i.pr ? <a className={'tag ' + (i.pr.checks === 'failure' ? 's-failed' : i.pr.checks === 'success' ? 's-done' : 's-running')} href={i.pr.url} target="_blank" rel="noreferrer">PR #{i.pr.number}</a> : null}
          </li>
        ))}
      </ul>
      {m.items.length > 4 && <button className="mmore" onClick={() => setOpen(!open)}>{open ? 'Show less' : `Show all ${m.items.length}`}</button>}
    </article>
  )
}
