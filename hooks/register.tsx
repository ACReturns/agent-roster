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
                  {/* No value: the surface draws its own running indicator,
                      the same animated spinner Claude Code shows while working. */}
                  <Progress key={`spinner-${agent.name}`} label={agent.name} />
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
