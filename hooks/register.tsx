import { atom, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { ClawdIds } from '../types'

const PANE = 'agent-roster'
const STORE_KEY = 'ids'

// Bump the shape tag if this value's meaning changes later.
const ids = atom({ plugin: 'agent-roster', key: 'ids' } as const, {} as ClawdIds, {
  shape: 'ids-1',
})

type Agent = { name: string; description: string }

// Claude Code's working spinner: the same glyphs it cycles through while a
// turn runs, played forward then back, in Claude's orange.
const SPINNER_GLYPHS = ['·', '✢', '✳', '✶', '✻', '✽']
const SPINNER_FRAME_MS = 120
const SPINNER_COLOR = '#d77757'

// Desktop, VS Code and mobile draw an unvalued Progress as "Running…" text
// with no glyph, so there the spinner is drawn as an SVG whose frames take
// turns being visible via CSS.
function spinnerSvgSource(): string {
  const frames = [...SPINNER_GLYPHS, ...SPINNER_GLYPHS.slice().reverse()]
  const cycle = frames.length * SPINNER_FRAME_MS
  const slice = 100 / frames.length
  const style =
    `text{opacity:0;animation:spin-frame ${cycle}ms linear infinite}` +
    `@keyframes spin-frame{0%,${slice.toFixed(3)}%{opacity:1}${(slice + 0.001).toFixed(3)}%,100%{opacity:0}}`
  const texts = frames
    .map((glyph, i) => {
      const delay = i * SPINNER_FRAME_MS - cycle
      return (
        `<text x="8" y="12.5" text-anchor="middle" font-size="15" fill="${SPINNER_COLOR}" ` +
        `font-family="'Segoe UI Symbol','Apple Symbols','Noto Sans Symbols 2',sans-serif" ` +
        `style="animation-delay:${delay}ms">${glyph}</text>`
      )
    })
    .join('')
  return `<svg viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg"><style>${style}</style>${texts}</svg>`
}

const SPINNER_SVG_SOURCE = spinnerSvgSource()

function truncate(text: string, max: number): string {
  return text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text
}

function parseAgent(fileName: string, text: string): Agent | undefined {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!match) return undefined
  const front = match[1]
  const nameMatch = front.match(/^name:\s*(.+)$/m)
  const descMatch = front.match(/^description:\s*(.+)$/m)
  const name = (nameMatch?.[1] ?? fileName.replace(/\.md$/, '')).trim()
  const description = (descMatch?.[1] ?? '').trim()
  return { name, description }
}

async function agentsDir($: any): Promise<string> {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? ''
  return `${home.replace(/\\/g, '/')}/.claude/agents`
}

async function loadAgents($: any): Promise<Agent[]> {
  const dir = await agentsDir($)
  const entries = await $.fs.list(dir).catch(() => [])
  const files = entries.filter(entry => entry.kind === 'file' && entry.name.endsWith('.md'))
  const agents: Agent[] = []

  for (const file of files) {
    const text = await $.fs.read(`${dir}/${file.name}`).catch(() => undefined)
    if (text === undefined) continue
    const agent = parseAgent(file.name, text)
    if (agent) agents.push(agent)
  }

  agents.sort((a, b) => a.name.localeCompare(b.name))
  return agents
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'agent-roster',
      description: 'Open the agent roster pane',
    })
    await $.command.register({
      name: 'clawd-id',
      description: "Set or clear an agent's Clawd identifier",
      argumentHint: '<agent> [identifier]',
    })

    const stored = await $.store.get(STORE_KEY)
    if (stored && typeof stored === 'object') {
      await update($, ids, () => stored as ClawdIds)
    }

    void $.ui.open({ id: PANE, title: 'Agent Roster' })

    return next(e)
  })

  on('command.run', { command: 'agent-roster' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Agent Roster' })
    return { text: 'Agent roster pane opened.' }
  })

  on('command.run', { command: 'clawd-id' }, async ($, e) => {
    const args = e.args.trim()
    const spaceIndex = args.indexOf(' ')
    const agentName = (spaceIndex === -1 ? args : args.slice(0, spaceIndex)).trim()
    const identifier = spaceIndex === -1 ? '' : args.slice(spaceIndex + 1).trim()

    if (!agentName) {
      return {
        text: 'Usage: /clawd-id <agent> [identifier] (leave the identifier out to reset it).',
      }
    }

    const agents = await loadAgents($)
    if (!agents.some(agent => agent.name === agentName)) {
      return { text: `No agent named "${agentName}" found under ~/.claude/agents.` }
    }

    const updated = await update($, ids, map => {
      const copy = { ...map }
      if (identifier) copy[agentName] = identifier
      else delete copy[agentName]
      return copy
    })
    await $.store.set(STORE_KEY, updated)

    return {
      text: identifier
        ? `${agentName}'s Clawd identifier is now "${identifier}".`
        : `${agentName}'s Clawd identifier was reset to its default.`,
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const resolved = $.ui.resolve(e)
    const { Box, Text, Button, Progress } = resolved as any
    const agents = await loadAgents($)

    // The terminal's Progress with no value is its real spinner; elsewhere it
    // is only words, so draw the glyph ourselves beside a bold name.
    const renderHeader = (agent: Agent) => {
      if (e.surface === 'terminal') {
        return <Progress key={`spinner-${agent.name}`} label={agent.name} color={SPINNER_COLOR} />
      }
      const { Svg } = resolved as any
      return (
        <Box flexDirection="row">
          <Svg
            key={`spinner-${agent.name}`}
            source={SPINNER_SVG_SOURCE}
            alt="working"
            width={16}
            height={16}
          />
          <Text> </Text>
          <Text bold>{agent.name}</Text>
        </Box>
      )
    }

    return (
      <Box flexDirection="column">
        <Text bold>Clawd Agent Roster {'—'} {agents.length} agents</Text>
        <Text dimColor>Press edit, then type the new identifier and Enter.</Text>
        <Text> </Text>
        {agents.length === 0 && (
          <Text dimColor>No agents found under ~/.claude/agents.</Text>
        )}
        {agents.map(agent => {
          return (
            <Box flexDirection="column" key={agent.name}>
              <Box flexDirection="row">
                <Box flexDirection="column">
                  {renderHeader(agent)}
                  <Box flexDirection="row">
                    <Text dimColor>{truncate(agent.description, 72)} </Text>
                    <Button
                      key={`edit-${agent.name}`}
                      plain
                      label="edit"
                      onPress={() =>
                        $.prompt.fill({ text: `/clawd-id ${agent.name} `, mode: 'replace' })
                      }
                    />
                  </Box>
                </Box>
              </Box>
              <Text> </Text>
            </Box>
          )
        })}
      </Box>
    )
  })
}
