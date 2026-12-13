// The sidebar panel: who is waiting on you, oldest first. Orca compiles this file when it loads.
import {
  atom,
  Button,
  EmptyState,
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
import type { PanelRow } from './protocol'

/** null until the worker first answers. */
const rows = atom<readonly PanelRow[] | null>(null)
const auto = atom(false)
/** `panel.enabled` from `~/.orca-next-agent/config.json`; on until the worker says otherwise. */
const enabled = atom(true)
/** What the last jump did, when it did not simply work. */
const note = atom<string | null>(null)

const showResult = ({ message }: { message: string }): void => set(note, message.startsWith('Jumped to') ? null : message)

const loadAuto = async (): Promise<void> => set(auto, (await settings.get('autoNext')) === true)

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('queue.changed', (payload) => set(rows, payload.rows)),
    plugin.on('config.changed', (config) => set(enabled, config.panel.enabled)),
    settings.onDidChange(({ key }) => void (key === 'autoNext' && loadAuto()))
  )
  void plugin.request('queue.get').then((answer) => set(rows, answer.rows))
  void plugin.request('config.get').then((config) => set(enabled, config.panel.enabled))
  void loadAuto()
}

const describe = (row: PanelRow): string => {
  const state = row.host ? `${row.state} on ${row.host}` : row.state
  return row.pending ? `${state} · wants to run: ${row.pending}` : state
}

export default function Panel() {
  // Orca cannot remove a manifest panel at runtime, so a turned-off panel says so instead.
  if (!read(enabled)) {
    return (
      <EmptyState
        icon="settings"
        title="Next Agent panel is turned off"
        description="Set panel.enabled to true in ~/.orca-next-agent/config.json to show who is waiting."
      />
    )
  }
  const list = read(rows)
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
            <ListItem
              key={row.key}
              icon="agent"
              title={row.title}
              description={describe(row)}
              onPress={() => plugin.request('queue.jump', { key: row.key }).then(showResult)}
            >
              <RelativeTime at={row.since} format="short" muted />
            </ListItem>
          ))}
        </List>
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
