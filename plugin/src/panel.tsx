// The sidebar panel: who is waiting on you, oldest first. Orca compiles this file when it loads.
import {
  atom,
  Button,
  Collapsible,
  EmptyState,
  IconButton,
  List,
  ListItem,
  plugin,
  read,
  RelativeTime,
  Row,
  set,
  settings,
  Stack,
  Switch,
  Text,
  type PanelContext
} from 'orca'
import { DEFAULT_CONFIG, type Config } from './config'
import type { HoldAction, PanelLine, PanelRow } from './protocol'

/** null until the worker first answers. */
const line = atom<PanelLine | null>(null)
const auto = atom(false)
/** `~/.orca-next-agent/config.json`; the defaults until the worker answers. */
const config = atom<Config>(DEFAULT_CONFIG)
/** What the last jump did, when it did not simply work. */
const note = atom<string | null>(null)

const showResult = ({ message }: { message: string }): void => set(note, message.startsWith('Jumped to') ? null : message)

const showHold = ({ ok, message }: { ok: boolean; message: string }): void => set(note, ok ? null : message)

const hold = (key: string, action: HoldAction): void => void plugin.request('queue.hold', { key, action }).then(showHold)

const loadAuto = async (): Promise<void> => set(auto, (await settings.get('autoNext')) === true)

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('queue.changed', (payload) => set(line, payload)),
    plugin.on('config.changed', (next) => set(config, next)),
    settings.onDidChange(({ key }) => void (key === 'autoNext' && loadAuto()))
  )
  void plugin.request('queue.get').then((answer) => set(line, answer))
  void plugin.request('config.get').then((next) => set(config, next))
  void loadAuto()
}

const describe = (row: PanelRow): string => {
  const state = [row.pinned ? 'pinned' : null, row.host ? `${row.state} on ${row.host}` : row.state].filter(Boolean).join(', ')
  return row.pending ? `${state} · wants to run: ${row.pending}` : state
}

export default function Panel() {
  // Orca cannot remove a manifest panel at runtime, so a turned-off panel says so instead.
  const { panel, snooze, pin } = read(config)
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
        <List label="Agents waiting on you">
          {(list ?? []).map((row) => (
            // Not pressable: a pressable row cannot hold the buttons.
            <ListItem key={row.key} icon={row.pinned ? 'flag' : 'agent'} title={row.title} description={describe(row)}>
              <Row gap="xs">
                <RelativeTime at={row.since} format="short" muted />
                <IconButton
                  icon="next"
                  size="sm"
                  label={`Jump to ${row.title}`}
                  onPress={() => plugin.request('queue.jump', { key: row.key }).then(showResult)}
                />
                {pin.enabled && (
                  <IconButton
                    icon={row.pinned ? 'close' : 'flag'}
                    size="sm"
                    label={row.pinned ? `Unpin ${row.title}` : `Pin ${row.title}`}
                    onPress={() => hold(row.key, row.pinned ? 'unpin' : 'pin')}
                  />
                )}
                {snooze.enabled && (
                  <IconButton
                    icon="pause"
                    size="sm"
                    label={`Snooze ${row.title} for ${snooze.minutes} min`}
                    onPress={() => hold(row.key, 'snooze')}
                  />
                )}
              </Row>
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
      {message && (
        <Text size="xs" tone="warning">
          {message}
        </Text>
      )}
      <Switch label="Auto jump after you answer" checked={read(auto)} onChange={(on) => void settings.set('autoNext', on)} />
    </Stack>
  )
}
