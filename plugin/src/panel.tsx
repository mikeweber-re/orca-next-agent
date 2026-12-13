// The sidebar panel: who is waiting on you, oldest first. Orca compiles this file when it loads.
import {
  atom,
  Button,
  Card,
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
  Stack,
  storage,
  Switch,
  Text,
  update,
  type PanelContext
} from 'orca'
import { DEFAULT_CONFIG, GROUP_BY, type Config, type GroupBy } from './config'
import { groupRows } from './grouping'
import type { HoldAction, PanelLine, PanelRow, StalledRow } from './protocol'
import { aggregate, dayOf, formatDuration, parseWaits, storageKey, type DayStats } from './stats'

/** null until the worker first answers. */
const line = atom<PanelLine | null>(null)
/** Agents whose terminal closed while they waited. */
const stalled = atom<readonly StalledRow[]>([])
const auto = atom(false)
/** `~/.orca-next-agent/config.json`; the defaults until the worker answers. */
const config = atom<Config>(DEFAULT_CONFIG)
/** What the last jump did, when it did not simply work. */
const note = atom<string | null>(null)
/** Today's waits, summed; null until read. */
const today = atom<DayStats | null>(null)

// ponytail: reads on a storage change only, so just after midnight "Today" shows yesterday until the next wait ends.
const loadToday = async (): Promise<void> => {
  const now = Date.now()
  set(today, aggregate(parseWaits(await storage.get(storageKey(now))), dayOf(now)))
}

const showResult = ({ message }: { message: string }): void => set(note, /^(Jumped to|Resumed) /.test(message) ? null : message)

const showHold = ({ ok, message }: { ok: boolean; message: string }): void => set(note, ok ? null : message)

/** What each card's reply box holds, by queue key. */
const drafts = atom<Readonly<Record<string, string>>>({})

const answer = (key: string, text: string, enter: boolean): void =>
  void plugin.request('queue.answer', { key, text, enter }).then(showHold)

const reply = (key: string, text: string): void => {
  if (text.trim() === '') return
  update(drafts, (all) => ({ ...all, [key]: '' }))
  answer(key, text, true)
}

const hold = (key: string, action: HoldAction): void => void plugin.request('queue.hold', { key, action }).then(showHold)

const loadAuto = async (): Promise<void> => set(auto, (await settings.get('autoNext')) === true)

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('queue.changed', (payload) => set(line, payload)),
    plugin.on('config.changed', (next) => set(config, next)),
    plugin.on('stalled.changed', (payload) => set(stalled, payload.stalled)),
    settings.onDidChange(({ key }) => void (key === 'autoNext' && loadAuto())),
    storage.onDidChange(({ key }) => void (key === storageKey(Date.now()) && loadToday()))
  )
  void plugin.request('queue.get').then((answer) => set(line, answer))
  void plugin.request('stalled.get').then((answer) => set(stalled, answer.stalled))
  void plugin.request('config.get').then((next) => set(config, next))
  void loadAuto()
  void loadToday()
}

const describe = (row: PanelRow): string => {
  const state = [row.pinned ? 'pinned' : null, row.host ? `${row.state} on ${row.host}` : row.state].filter(Boolean).join(', ')
  return row.pending ? `${state} · wants to run: ${row.pending}` : state
}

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

/** The terminal's last lines (a finished turn's last message when cleaned), or a word on why there are none. Nothing until the first read. */
const previewBody = (row: PanelRow, cleanup: boolean) => {
  if (row.preview === undefined) return null
  if (row.preview === null) return <Text size="xs" muted>No preview: Orca could not read this terminal.</Text>
  if (row.preview === '') return <Text size="xs" muted>The terminal shows nothing yet.</Text>
  if (row.state !== 'done' || !cleanup) return <CodeView code={row.preview} label={`Last lines of ${row.title}`} maxHeight="sm" />
  return (
    <Stack gap="xs">
      <Text size="xs" muted>
        finished · last message
      </Text>
      <CodeView code={row.preview} label={`Last message of ${row.title}, finished`} maxHeight="sm" />
    </Stack>
  )
}

/** The answer buttons and reply box; none for a paired-host pane (host calls reach this machine only). */
const answerControls = (row: PanelRow, { answers }: Config) => {
  if (!answers.enabled || row.host) return null
  return (
    <Stack gap="xs">
      {answers.buttons.length > 0 && (
        <Row gap="xs" wrap>
          {answers.buttons.map((button, index) => (
            <Button
              key={`answer:${row.key}:${index}`}
              size="sm"
              variant="outline"
              tooltip={`Type ${JSON.stringify(button.text)}${button.enter ? ' and Enter' : ''} into ${row.title}`}
              onPress={() => answer(row.key, button.text, button.enter)}
            >
              {button.label}
            </Button>
          ))}
        </Row>
      )}
      {answers.reply && (
        <Input
          key={`reply:${row.key}`}
          label={`Reply to ${row.title}`}
          labelHidden
          placeholder="Reply, then Enter"
          value={read(drafts)[row.key] ?? ''}
          onChange={(text) => update(drafts, (all) => ({ ...all, [row.key]: text }))}
          onSubmit={(text) => reply(row.key, text)}
        />
      )}
    </Stack>
  )
}

/**
 * One agent in line: title, state, wait, its buttons, and the end of its terminal. A card, not a
 * pressable ListItem, since a pressable row cannot hold the buttons.
 */
const agentCard = (row: PanelRow, config: Config) => {
  const { snooze, pin, preview } = config
  return (
  <Card key={row.key} title={row.title} description={describe(row)}>
    <Stack gap="sm">
      <Row justify="between" wrap>
        <RelativeTime at={row.since} format="short" muted />
        <Row gap="xs">
          {preview.enabled && (
            <IconButton
              key={`refresh:${row.key}`}
              icon="refresh"
              size="sm"
              variant="ghost"
              label={`Read ${row.title} again`}
              onPress={() => plugin.request('preview.refresh', { key: row.key })}
            />
          )}
          {pin.enabled && (
            <IconButton
              icon={row.pinned ? 'close' : 'flag'}
              size="sm"
              variant="ghost"
              label={row.pinned ? `Unpin ${row.title}` : `Pin ${row.title}`}
              onPress={() => hold(row.key, row.pinned ? 'unpin' : 'pin')}
            />
          )}
          {snooze.enabled && (
            <IconButton
              icon="pause"
              size="sm"
              variant="ghost"
              label={`Snooze ${row.title} for ${snooze.minutes} min`}
              onPress={() => hold(row.key, 'snooze')}
            />
          )}
          <Button
            key={`jump:${row.key}`}
            size="sm"
            icon="next"
            tooltip={`Jump to ${row.title}`}
            onPress={() => plugin.request('queue.jump', { key: row.key }).then(showResult)}
          >
            Jump
          </Button>
        </Row>
      </Row>
      {preview.enabled && previewBody(row, preview.cleanup)}
      {answerControls(row, config)}
    </Stack>
  </Card>
  )
}

const Today = ({ stats }: { stats: DayStats | null }) => (
  <Collapsible title="Today" defaultOpen={false}>
    {stats === null ? (
      <Text muted>Loading…</Text>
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
        <KeyValue label="Waited longest in total" items={stats.top.map((a) => ({ label: a.title, value: formatDuration(a.totalMs) }))} />
      </Stack>
    )}
  </Collapsible>
)

export default function Panel() {
  // Orca cannot remove a manifest panel at runtime, so a turned-off panel says so instead.
  const { panel, snooze, stats } = read(config)
  if (!panel.enabled) {
    return (
      <EmptyState
        icon="settings"
        title="Next Agent panel is turned off"
        description="Set panel.enabled to true in ~/.orca-next-agent/config.json to show who is waiting."
      />
    )
  }
  const current = read(line)
  const list = current?.rows ?? null
  const snoozed = snooze.enabled ? (current?.snoozed ?? []) : []
  const message = read(note)
  return (
    <Stack gap="md">
      <Row justify="between">
        <Text weight="semibold">{list === null ? 'Loading…' : `${list.length} need${list.length === 1 ? 's' : ''} you`}</Text>
        <Button size="sm" icon="next" disabled={!list?.length} onPress={() => plugin.request('queue.next').then(showResult)}>
          Jump to next
        </Button>
      </Row>
      {list?.length === 0 ? (
        <EmptyState icon="check" title="No agent needs you" />
      ) : (
        groupRows(list ?? [], panel.groupBy).map((group) => (
          <Stack key={group.key} gap="xs">
            {panel.groupBy !== 'none' && <Text size="sm" weight="semibold">{`${group.label} (${group.rows.length})`}</Text>}
            <Stack gap="sm">{group.rows.map((row) => agentCard(row, read(config)))}</Stack>
          </Stack>
        ))
      )}
      {(current?.autoApproved ?? []).length > 0 && (
        <List label="Calls approve rules answered">
          {(current?.autoApproved ?? []).map((done) => (
            <ListItem
              key={`approved:${done.at}:${done.title}`}
              icon="check"
              title={`auto-approved: ${done.summary}`}
              description={`${done.title} · pressed ${done.answer}`}
            >
              <RelativeTime at={done.at} format="short" muted />
            </ListItem>
          ))}
        </List>
      )}
      {snoozed.length > 0 && (
        <Collapsible title={`Snoozed (${snoozed.length})`} defaultOpen={false}>
          <List label="Snoozed agents">
            {snoozed.map((row) => (
              <ListItem key={row.key} icon="pause" title={row.title} description={describe(row)}>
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
      )}
      {read(stalled).length > 0 && (
        <Stack gap="sm">
          <Text weight="semibold">Stalled</Text>
          <List label="Agents whose terminal closed while they waited">
            {read(stalled).map((lost) => (
              <ListItem
                key={lost.key}
                icon="agent"
                title={lost.title}
                description={lost.resumable ? 'terminal closed' : 'terminal closed · Orca did not say which agent, so no Resume'}
              >
                <Row gap="xs" align="center">
                  <RelativeTime at={lost.lostAt} format="short" muted />
                  {lost.resumable && (
                    <Button size="sm" onPress={() => plugin.request('stalled.resume', { key: lost.key }).then(showResult)}>
                      Resume
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onPress={() => plugin.request('stalled.dismiss', { key: lost.key }).then((answer) => set(stalled, answer.stalled))}
                  >
                    Dismiss
                  </Button>
                </Row>
              </ListItem>
            ))}
          </List>
        </Stack>
      )}
      {message && (
        <Text size="xs" tone="warning">
          {message}
        </Text>
      )}
      <Select
        label="Group by"
        value={panel.groupBy}
        options={GROUP_BY.map((value) => ({ value, label: GROUP_LABEL[value] }))}
        onChange={setGroupBy}
      />
      <Switch label="Auto jump after you answer" checked={read(auto)} onChange={(on) => void settings.set('autoNext', on)} />
      {stats.enabled && <Today stats={read(today)} />}
    </Stack>
  )
}
