import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { skillName, support } from './catalog.js'
import { AGENTS, hasBin, hasSkill } from './env.js'
import { exec } from './exec.js'

const json = (text, fallback) => {
  try {
    return JSON.parse(text)
  } catch {
    return fallback
  }
}

/** Plugins each agent already has, compared by name because marketplaces differ. */
async function listPlugins(bins, cwd) {
  const list = async (bin, args) => (bins[bin] ? (await exec([bin, 'plugin', 'list', ...args], { cwd, timeout: 60_000 })).stdout : '')
  const [claude, codex, agy] = await Promise.all([list('claude', ['--json']), list('codex', ['--json']), list('agy', ['--json'])])
  return {
    'claude-code': json(claude, [])
      .filter((p) => p.scope === 'user' || p.projectPath === cwd)
      .map((p) => ({ name: p.id.split('@')[0], id: p.id, scope: p.scope, version: p.version })),
    codex: (json(codex, {}).installed ?? []).map((p) => ({ name: p.name, id: p.pluginId, marketplace: p.marketplaceName, scope: 'user', version: p.version })),
    antigravity: json(agy, []).map((p) => ({ name: p.name, id: p.name, scope: 'user', version: p.version, path: p.path })),
  }
}

export async function detect(loc) {
  const bins = Object.fromEntries(['claude', 'codex', 'agy', 'git', 'uvx', 'npm', 'brew', 'rtk', 'openspec', 'playwright-cli'].map((b) => [b, hasBin(b)]))
  return { bins, plugins: await listPlugins(bins, loc.cwd) }
}

export const instructionFile = (agent, scope, loc) => {
  if (scope === 'project') return join(loc.cwd, agent === 'claude-code' ? 'CLAUDE.md' : 'AGENTS.md')
  if (agent === 'claude-code') return join(loc.claude, 'CLAUDE.md')
  return agent === 'codex' ? join(loc.codex, 'AGENTS.md') : null
}

const contains = (file, text) => file !== null && existsSync(file) && readFileSync(file, 'utf8').includes(text)

/** Returns where the item is already available to the agent ("project", "global"), or null. */
export function installedAt(item, agent, scope, state, loc) {
  const scopes = scope === 'project' ? ['project', 'global'] : ['global']
  const how = support(item, agent)
  if (how.type === 'plugin') {
    const name = how.id?.split('@')[0] ?? item.id
    const found = state.plugins[agent].filter((p) => p.name === name)
    if (scope === 'project' && found.some((p) => p.scope !== 'user')) return 'project'
    return found.some((p) => p.scope === 'user') ? 'global' : null
  }
  if (how.type === 'append') return scopes.find((s) => contains(instructionFile(agent, s, loc), item.marker)) ?? null
  if (item.marker) return existsSync(join(loc.cwd, item.marker)) && hasSkill(item.markerSkill, agent, 'project', loc) ? 'project' : null
  const skill = item.path ? skillName(item) : item.markerSkill
  if (!skill) return null
  return scopes.find((s) => hasSkill(skill, agent, s, loc)) ?? null
}

/** The instruction file that already carries the rules for this agent, if any. */
export const fileWithRules = (rules, agent, loc) =>
  ['project', 'global'].map((s) => instructionFile(agent, s, loc)).find((file) => contains(file, rules.marker))

export const agentName = (id) => AGENTS[id].name
