// The sidebar panel: who is waiting on you, oldest first. Orca compiles this file when it loads.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Code,
  CodeView,
  Collapsible,
  EmptyState,
  IconButton,
  Input,
  KeyValue,
  List,
  ListItem,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  set,
  settings,
  Skeleton,
  Stack,
  storage,
  Switch,
  Text,
  Toolbar,
  update,
  type IconName,
  type PanelContext,
  type Tone
} from 'orca'
import { DEFAULT_CONFIG, GROUP_BY, type AnswerButton, type Config, type GroupBy, type TypedAnswer } from './config'
import { kindOf, RESOLUTION_LABEL, type Feed, type FeedItem, type PanelAnswerKind, type ResolvedItem } from './feed'
import { groupRows } from './grouping'
import { withKey, type KeyHints } from './keys'
import type { AutoApprovedRow, HoldAction, PanelLine, PanelRow, SnoozedRow, StalledRow } from './protocol'
import { aggregate, dayOf, formatDuration, parseWaits, storageKey, type DayStats } from './stats'

/** null until the worker first answers. */
const line = atom<PanelLine | null>(null)
/** Agents whose terminal closed while they waited. */
const stalled = atom<readonly StalledRow[]>([])
const auto = atom(false)
/** This machine's shortcut names (Cmd on macOS, Ctrl elsewhere); null while the shortcuts are off or unknown. */
const keys = atom<KeyHints | null>(null)
/** `~/.orca-next-agent/config.json`; the defaults until the worker answers. */
const config = atom<Config>(DEFAULT_CONFIG)
/** What the last action did, when it did not simply work. Cleared by the next one that works, or Dismiss. */
const note = atom<string | null>(null)
/** Today's waits, summed; null until read. */
const today = atom<DayStats | null>(null)
/** The feed (Approve and Deny targets, and the Resolved history); null until the worker first answers. */
const feed = atom<Feed | null>(null)
/** What each card's reply box holds, by queue key. */
const drafts = atom<Readonly<Record<string, string>>>({})

/** The open card's queue key, or null: every card starts closed. One at a time. */
const open = atom<string | null>(null)
/** Cards whose prompt shows in full, by queue key. */
const fullPrompt = atom<Readonly<Record<string, true>>>({})

/** `keys` with `key` in it when `on`, without it otherwise. */
const toggleKey = (keys: Readonly<Record<string, true>>, key: string, on: boolean): Readonly<Record<string, true>> =>
  on ? { ...keys, [key]: true as const } : Object.fromEntries(Object.entries(keys).filter(([k]) => k !== key))

/** The open card's key, while it is still in line (`keys`); a card that left closes. */
export const openKey = (picked: string | null, keys: readonly string[]): string | null => (picked !== null && keys.includes(picked) ? picked : null)

// NOTE: reads on a storage change only, so just after midnight "Today" shows yesterday until the next wait ends.
const loadToday = async (): Promise<void> => {
  const now = Date.now()
  set(today, aggregate(parseWaits(await storage.get(storageKey(now))), dayOf(now)))
}

const showResult = ({ message }: { message: string }): void => set(note, /^(Jumped to|Resumed) /.test(message) ? null : message)

const showHold = ({ ok, message }: { ok: boolean; message: string }): void => set(note, ok ? null : message)

/** Types into the agent's terminal. `as` (Approve, Deny, a reply with the feed on) tells the Resolved list how it ended. */
const answer = (key: string, { text, enter }: TypedAnswer, as?: PanelAnswerKind): void =>
  void plugin.request('queue.answer', { key, text, enter, ...(as ? { as } : {}) }).then(showHold)

const reply = (key: string, text: string, as?: 'replied'): void => {
  if (text.trim() === '') return
  update(drafts, (all) => ({ ...all, [key]: '' }))
  answer(key, { text, enter: true }, as)
}

const jumpTo = (key: string): void => void plugin.request('queue.jump', { key }).then(showResult)

const hold = (key: string, action: HoldAction): void => void plugin.request('queue.hold', { key, action }).then(showHold)

const loadAuto = async (): Promise<void> => set(auto, (await settings.get('autoNext')) === true)

export function setup(ctx: PanelContext): void {
  // Each time the panel opens, every card starts closed with its prompt cut short.
  set(open, null)
  set(fullPrompt, {})
  ctx.subscriptions.push(
    plugin.on('queue.changed', (payload) => set(line, payload)),
    plugin.on('config.changed', (next) => set(config, next)),
    plugin.on('stalled.changed', (payload) => set(stalled, payload.stalled)),
    plugin.on('feed.changed', (next) => set(feed, next)),
    plugin.on('keys.changed', (payload) => set(keys, payload.keys)),
    settings.onDidChange(({ key }) => void (key === 'autoNext' && loadAuto())),
    storage.onDidChange(({ key }) => void (key === storageKey(Date.now()) && loadToday()))
  )
  void plugin.request('queue.get').then((answer) => set(line, answer))
  void plugin.request('stalled.get').then((answer) => set(stalled, answer.stalled))
  void plugin.request('config.get').then((next) => set(config, next))
  void plugin.request('feed.get').then((next) => set(feed, next))
  void plugin.request('keys.get').then((payload) => set(keys, payload.keys))
  void loadAuto()
  void loadToday()
}

const STATE_TONE: Record<PanelRow['state'], Tone> = { blocked: 'danger', waiting: 'warning', done: 'neutral' }

/** Where the agent runs: its paired host, else its workspace. */
const placeOf = (row: PanelRow): string | undefined => (row.host ? `on ${row.host}` : row.workspace)

/** Grouped by workspace, the group header already names the place (workspace, else paired host), so the card does not. */
const cardPlace = (row: PanelRow, groupBy: GroupBy): string | undefined => (groupBy === 'workspace' ? undefined : placeOf(row))

const needYou = (count: number): string => `${count} need${count === 1 ? 's' : ''} you`

const GROUP_LABEL: Record<GroupBy, string> = { none: 'No groups', workspace: 'Workspace', project: 'Project' }
const isGroupBy = (value: string): value is GroupBy => (GROUP_BY as readonly string[]).includes(value)

/** Asks the worker to write the choice into config.json; the worker's `config.changed` redraws too. */
const setGroupBy = (value: string): void => {
  if (!isGroupBy(value)) return
  void plugin.request('config.set', { patch: { panel: { groupBy: value } } }).then((answer) => {
    if (answer.ok) set(config, answer.config)
    else set(note, answer.message)
  })
}

/** Prompts longer than this many lines get a Show all button; shorter ones fit the small box. */
const SHORT_PROMPT_LINES = 8

/**
 * What the agent asks: its full last message when read (else the terminal's last lines), in a small
 * box with Show all for long ones, or a word on why there is none. Nothing until the first read.
 */
const promptBody = (row: PanelRow, cleanup: boolean, full: boolean) => {
  if (row.preview === undefined) return null
  if (row.preview === null) return <Text size="xs" muted>Can't read this terminal</Text>
  const code = row.prompt ?? row.preview
  if (code === '') return <Text size="xs" muted>Nothing here yet</Text>
  const finished = row.state === 'done' && cleanup
  const label = finished ? `Last message of ${row.title}, finished` : row.prompt !== undefined ? `Last message of ${row.title}` : `Last lines of ${row.title}`
  const long = code.split('\n').length > SHORT_PROMPT_LINES
  return (
    <Stack gap="xs">
      {finished && (
        <Text size="xs" muted>
          finished, last message
        </Text>
      )}
      <CodeView code={code} label={label} maxHeight={full ? 'none' : 'sm'} wrap />
      {long && (
        <Button
          key={`more:${row.key}`}
          size="sm"
          variant="ghost"
          icon={full ? 'collapse' : 'expand'}
          onPress={() => update(fullPrompt, (all) => toggleKey(all, row.key, !full))}
        >
          {full ? 'Show less' : 'Show all'}
        </Button>
      )}
    </Stack>
  )
}

/** What a card knows beyond its row. */
type CardContext = {
  readonly config: Config
  /** Its feed item, when the feed is on and has it. */
  readonly item: FeedItem | undefined
  readonly isOpen: boolean
  /** First in line: the one "Jump to next" picks first. Its Jump is the biggest button. */
  readonly isTop: boolean
  readonly full: boolean
  readonly now: number
}

/** Approve and Deny show for a local permission request with the feed on. */
const offersApproval = (row: PanelRow, { config, item }: CardContext): boolean =>
  config.feed.enabled && kindOf(row) === 'permission' && !row.host && (item?.local ?? true)

/** Answer buttons that do not type the same thing as Approve or Deny. */
const extraButtons = (buttons: readonly AnswerButton[], approve: TypedAnswer, deny: TypedAnswer): readonly AnswerButton[] =>
  buttons.filter((button) => ![approve, deny].some((same) => same.text === button.text && same.enter === button.enter))

/** Approve, Deny and the answer buttons; none for a paired-host pane (host calls reach this machine only). */
const answerButtons = (row: PanelRow, context: CardContext) => {
  const { answers, feed: options } = context.config
  if (row.host) return []
  const approval = offersApproval(row, context)
  const buttons = !answers.enabled ? [] : approval ? extraButtons(answers.buttons, options.approveAnswer, options.denyAnswer) : answers.buttons
  return [
    ...(approval
      ? [
          <Button key={`approve:${row.key}`} size="sm" tone="success" tooltip={`Approve: type into ${row.title}`} onPress={() => answer(row.key, options.approveAnswer, 'approved')}>
            Approve
          </Button>,
          <Button key={`deny:${row.key}`} size="sm" variant="outline" tone="danger" tooltip={`Deny: type into ${row.title}`} onPress={() => answer(row.key, options.denyAnswer, 'denied')}>
            Deny
          </Button>
        ]
      : []),
    ...buttons.map((button, index) => (
      <Button
        key={`answer:${row.key}:${index}`}
        size="sm"
        variant="outline"
        tooltip={`Send ${JSON.stringify(button.text)}`}
        onPress={() => answer(row.key, button)}
      >
        {button.label}
      </Button>
    ))
  ]
}

/** A form's first question as it sits in the call's JSON, escapes and all. */
const QUESTION = /"question":\s*"((?:[^"\\]|\\.)*)"/

/**
 * The closed card's call line: a form reads as its first question ("Form: ..."), on one line;
 * anything else, or a form whose question can't be read, keeps the worker's summary.
 */
export const formSummary = (pending: string, pendingFull: string | undefined): string => {
  const call = pendingFull ?? pending
  const found = call.startsWith('AskUserQuestion ') ? QUESTION.exec(call)?.[1] : undefined
  if (found === undefined) return pending
  try {
    const question = String(JSON.parse(`"${found}"`)).replace(/\s+/g, ' ').trim()
    return question === '' ? pending : `Form: ${question}`
  } catch {
    return pending
  }
}

/** Refresh, pin and snooze, as small icons. */
const holdIcons = (row: PanelRow, { snooze, pin, preview }: Config) => [
  ...(preview.enabled
    ? [<IconButton key={`refresh:${row.key}`} icon="refresh" size="sm" variant="ghost" label={`Read ${row.title} again`} tooltip="Refresh" onPress={() => plugin.request('preview.refresh', { key: row.key })} />]
    : []),
  ...(pin.enabled
    ? [
        <IconButton
          key={`pin:${row.key}`}
          icon="star"
          size="sm"
          variant="ghost"
          tone={row.pinned ? 'accent' : 'neutral'}
          label={row.pinned ? `Unpin ${row.title}` : `Pin ${row.title}`}
          tooltip={row.pinned ? 'Unpin' : 'Pin'}
          onPress={() => hold(row.key, row.pinned ? 'unpin' : 'pin')}
        />
      ]
    : []),
  ...(snooze.enabled
    ? [<IconButton key={`snooze:${row.key}`} icon="pause" size="sm" variant="ghost" label={`Snooze ${row.title} for ${snooze.minutes} min`} tooltip={`Snooze ${snooze.minutes}m`} onPress={() => hold(row.key, 'snooze')} />]
    : [])
]

/** The open card's body: the pending call, the prompt, the buttons and the reply box. */
const cardBody = (row: PanelRow, context: CardContext) => {
  const { config } = context
  const buttons = answerButtons(row, context)
  const showReply = config.answers.enabled && config.answers.reply && !row.host && (context.item?.local ?? true)
  const prompt = config.preview.enabled ? promptBody(row, config.preview.cleanup, context.full) : null
  return (
    <Stack gap="xs">
      {row.pending && (
        <Stack gap="xs">
          {/* A caption only when the prompt below could be mistaken for the call. */}
          {prompt !== null && (
            <Text size="xs" muted>
              Wants to run
            </Text>
          )}
          {row.pendingFull ? <Code block>{row.pendingFull}</Code> : <Code>{row.pending}</Code>}
        </Stack>
      )}
      {prompt}
      <Row justify="between" align="center" wrap>
        <Row gap="xs" wrap>
          {buttons}
        </Row>
        <Row gap="xs">{holdIcons(row, config)}</Row>
      </Row>
      {showReply && (
        <Input
          key={`reply:${row.key}`}
          label={`Reply to ${row.title}`}
          labelHidden
          placeholder="Reply, then Enter"
          value={read(drafts)[row.key] ?? ''}
          onChange={(text) => update(drafts, (all) => ({ ...all, [row.key]: text }))}
          onSubmit={(text) => reply(row.key, text, config.feed.enabled ? 'replied' : undefined)}
        />
      )}
    </Stack>
  )
}

/**
 * One agent in line, in a bordered box. Closed (the default each time the panel opens): one line
 * with the title (cut short to fit), state, pin, wait and Jump, then (when there is one) one muted
 * line with the place and the pending call. Open (one card at a time): also what it asks, the
 * buttons and the reply box. A box, not a pressable ListItem, since a
 * pressable row cannot hold the buttons. Jump is the only filled accent button on a card.
 */
const agentCard = (row: PanelRow, context: CardContext) => {
  const { isOpen, isTop, now, config } = context
  const late = config.notify.enabled && now - row.since >= config.notify.afterMinutes * 60_000
  const place = cardPlace(row, config.panel.groupBy)
  const pendingLine = !isOpen && row.pending ? formSummary(row.pending, row.pendingFull) : undefined
  return (
    <Box key={row.key} border radius="md" padding="sm" background="card" gap="xs">
      {/* One line: the title takes the free space and truncates; the rest keeps its size. */}
      <Box direction="row" align="center" gap="xs">
        <Box grow minWidth={0}>
          <Text weight="semibold" truncate>
            {row.title}
          </Text>
        </Box>
        <Box direction="row" align="center" gap="xs" shrink={false}>
          <Badge tone={STATE_TONE[row.state]}>{row.state}</Badge>
          {row.pinned && <Badge tone="accent">★</Badge>}
          <RelativeTime at={row.since} format="short" {...(late ? { tone: 'warning' as const } : { muted: true })} />
          <Button
            key={`jump:${row.key}`}
            size={isTop ? 'md' : 'sm'}
            tone="accent"
            variant="solid"
            icon="next"
            tooltip={`Jump to ${row.title}`}
            onPress={() => jumpTo(row.key)}
          >
            Jump
          </Button>
          <IconButton
            key={`open:${row.key}`}
            icon={isOpen ? 'collapse' : 'expand'}
            size="sm"
            variant="ghost"
            label={isOpen ? `Close ${row.title}` : `Open ${row.title}`}
            tooltip={isOpen ? 'Close' : 'Open'}
            onPress={() => set(open, isOpen ? null : row.key)}
          />
        </Box>
      </Box>
      {(place || pendingLine) && (
        <Box minWidth={0}>
          <Text size="xs" muted truncate>
            {[place, pendingLine].filter(Boolean).join(' · ')}
          </Text>
        </Box>
      )}
      {isOpen && cardBody(row, context)}
    </Box>
  )
}

/** One line in Resolved, from the feed's history or an auto-approved call. */
type ResolvedEntry = { readonly key: string; readonly title: string; readonly description: string; readonly icon: IconName; readonly at: number }

const fromHistory = (item: ResolvedItem): ResolvedEntry => ({
  key: `resolved:${item.key}:${item.at}`,
  title: item.title,
  description: [RESOLUTION_LABEL[item.how], item.wants.split('\n')[0]].filter(Boolean).join(', '),
  icon: item.how === 'denied' || item.how === 'rule-denied' ? 'close' : 'check',
  at: item.at
})

const fromAutoApproved = (done: AutoApprovedRow): ResolvedEntry => ({
  key: `approved:${done.at}:${done.title}`,
  title: done.title,
  description: `auto-approved: ${done.summary}, pressed ${done.answer}`,
  icon: 'check',
  at: done.at
})

/**
 * Resolved, newest first: the feed's history, and calls approve rules answered that the history
 * does not hold yet (it gets them once the agent moves on).
 */
export const resolvedEntries = (history: readonly ResolvedItem[], autoApproved: readonly AutoApprovedRow[]): readonly ResolvedEntry[] => {
  const known = new Set(history.filter((item) => item.how === 'rule-approved').map((item) => `${item.title}\n${item.wants}`))
  return [...history.map(fromHistory), ...autoApproved.filter((done) => !known.has(`${done.title}\n${done.summary}`)).map(fromAutoApproved)].sort((a, b) => b.at - a.at)
}

const Resolved = ({ entries }: { entries: readonly ResolvedEntry[] }) =>
  entries.length === 0 ? null : (
    <Collapsible title={`Resolved (${entries.length})`} defaultOpen={false}>
      <List label="Resolved requests">
        {entries.map((entry) => (
          <ListItem key={entry.key} icon={entry.icon} title={entry.title} description={entry.description}>
            <RelativeTime at={entry.at} format="short" muted />
          </ListItem>
        ))}
      </List>
    </Collapsible>
  )

const Snoozed = ({ rows }: { rows: readonly SnoozedRow[] }) =>
  rows.length === 0 ? null : (
    <Collapsible title={`Snoozed (${rows.length})`} defaultOpen={false}>
      <List label="Snoozed agents">
        {rows.map((row) => (
          <ListItem key={row.key} icon="pause" title={row.title} description={[row.state, placeOf(row)].filter(Boolean).join(', ')}>
            <Row gap="xs">
              <Text size="xs" muted>
                <RelativeTime at={row.until} format="duration" muted /> left
              </Text>
              <Button size="sm" icon="play" onPress={() => hold(row.key, 'unsnooze')}>
                Unsnooze
              </Button>
            </Row>
          </ListItem>
        ))}
      </List>
    </Collapsible>
  )

/** Agents whose terminal closed while they waited: they need you, so they sit at the top. */
const Stalled = ({ lost }: { lost: readonly StalledRow[] }) =>
  lost.length === 0 ? null : (
    <Callout tone="warning" title="Stalled" icon="warning">
      <List label="Agents whose terminal closed while they waited">
        {lost.map((one) => (
          <ListItem key={one.key} icon="agent" title={one.title} description={one.resumable ? 'Terminal closed' : "Terminal closed, can't resume"}>
            <Row gap="xs" align="center">
              <RelativeTime at={one.lostAt} format="short" muted />
              {one.resumable && (
                <Button size="sm" onPress={() => plugin.request('stalled.resume', { key: one.key }).then(showResult)}>
                  Resume
                </Button>
              )}
              <Button size="sm" variant="ghost" onPress={() => plugin.request('stalled.dismiss', { key: one.key }).then((answer) => set(stalled, answer.stalled))}>
                Dismiss
              </Button>
            </Row>
          </ListItem>
        ))}
      </List>
    </Callout>
  )

/** The last action's problem, at the top until the next action works or you dismiss it. */
const Note = ({ message }: { message: string | null }) =>
  message === null ? null : (
    <Callout tone="warning">
      <Row justify="between" align="center">
        <Text size="sm">{message}</Text>
        <IconButton icon="close" size="sm" variant="ghost" label="Dismiss message" onPress={() => set(note, null)} />
      </Row>
    </Callout>
  )

const Today = ({ stats }: { stats: DayStats | null }) => (
  <Stack gap="xs">
    <Text size="sm" weight="semibold">
      Today
    </Text>
    {stats === null ? (
      <Skeleton shape="text" lines={3} label="Loading today's waits" />
    ) : stats.count === 0 ? (
      <Text muted>No finished waits today</Text>
    ) : (
      <Stack gap="sm">
        <KeyValue
          items={[
            { label: 'Waits', value: stats.count },
            { label: 'Average wait', value: formatDuration(stats.averageMs) },
            { label: 'Longest wait', value: formatDuration(stats.longestMs) }
          ]}
        />
        <KeyValue label="Longest waits" items={stats.top.map((a) => ({ label: a.title, value: formatDuration(a.totalMs) }))} />
      </Stack>
    )}
  </Stack>
)

/** Today's stats (when on), then Group by, folded into one section. */
const More = ({ groupBy, stats }: { groupBy: GroupBy; stats: DayStats | null | false }) => (
  <Collapsible title="More" defaultOpen={false}>
    <Stack gap="sm">
      {stats !== false && <Today stats={stats} />}
      <Select label="Group by" value={groupBy} options={GROUP_BY.map((value) => ({ value, label: GROUP_LABEL[value] }))} onChange={setGroupBy} />
    </Stack>
  </Collapsible>
)

const Loading = () => (
  <Stack gap="sm">
    <Skeleton key="loading:1" shape="block" label="Loading who is waiting" />
    <Skeleton key="loading:2" shape="block" label="Loading who is waiting" />
  </Stack>
)

export default function Panel() {
  // Orca cannot remove a manifest panel at runtime, so a turned-off panel says so instead.
  const current = read(config)
  const { panel, snooze, stats } = current
  if (!panel.enabled) {
    return (
      <EmptyState
        icon="settings"
        title="Next Agent panel is turned off"
        description="Turn on panel.enabled in config.json"
      />
    )
  }
  const inLine = read(line)
  const list = inLine?.rows ?? null
  const shownFeed = current.feed.enabled ? read(feed) : null
  const items = new Map((shownFeed?.items ?? []).map((item) => [item.key, item]))
  const groups = groupRows(list ?? [], panel.groupBy)
  const openNow = openKey(read(open), groups.flatMap((group) => group.rows.map((row) => row.key)))
  const full = read(fullPrompt)
  const now = Date.now()
  const top = list?.[0]?.key
  const card = (row: PanelRow) =>
    agentCard(row, { config: current, item: items.get(row.key), isOpen: row.key === openNow, isTop: row.key === top, full: full[row.key] === true, now })
  return (
    <Stack gap="sm">
      <Row gap="sm" align="center" wrap>
        <Toolbar label="Next Agent controls" gap="sm">
          <Button size="md" tone="accent" variant="solid" icon="next" disabled={!list?.length} tooltip={withKey('Jump to next', read(keys)?.next)} onPress={() => plugin.request('queue.next').then(showResult)}>
            Jump to next
          </Button>
          <Switch label="Auto" checked={read(auto)} onChange={(on) => void settings.set('autoNext', on)} />
        </Toolbar>
        {list !== null && <Badge tone={list.length > 0 ? 'warning' : 'neutral'}>{needYou(list.length)}</Badge>}
      </Row>
      <Note message={read(note)} />
      <Stalled lost={read(stalled)} />
      {list === null ? (
        <Loading />
      ) : list.length === 0 ? (
        <EmptyState icon="check" title="No agent needs you" />
      ) : (
        groups.map((group) => (
          <Stack key={group.key} gap="xs">
            {panel.groupBy !== 'none' && (
              <Box direction="row" align="center" gap="xs">
                <Box grow minWidth={0}>
                  <Text size="sm" weight="semibold" truncate>
                    {group.label}
                  </Text>
                </Box>
                <Box shrink={false}>
                  <Text size="sm" weight="semibold">{`(${group.rows.length})`}</Text>
                </Box>
              </Box>
            )}
            <Stack gap="xs">{group.rows.map(card)}</Stack>
          </Stack>
        ))
      )}
      <Snoozed rows={snooze.enabled ? (inLine?.snoozed ?? []) : []} />
      <Resolved entries={resolvedEntries(shownFeed?.history ?? [], inLine?.autoApproved ?? [])} />
      <More groupBy={panel.groupBy} stats={stats.enabled ? read(today) : false} />
    </Stack>
  )
}
