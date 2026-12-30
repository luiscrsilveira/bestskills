import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { catalog, items, skillName, skillUrl, support } from './catalog.js'
import { agentName, fileWithRules, installedAt, instructionFile } from './detect.js'
import { AGENTS, skillDirs } from './env.js'

const SKILLS_CLI = `skills@${catalog.skillsCli}`
const agentFlags = (agents) => agents.flatMap((a) => ['-a', a])

export const skillCommand = (item, agents, scope, sha) => [
  'npx', '-y', SKILLS_CLI, 'add', skillUrl(item, sha), ...agentFlags(agents), ...(scope === 'global' ? ['-g'] : []), '-y',
]

const npmGlobal = (pkg) => ['npm', 'install', '-g', `${pkg.name}@${pkg.version}`]

/** One entry per path that must exist afterwards; a path may have alternatives. */
const skillFiles = (name, agents, scope, loc) => agents.map((a) => skillDirs(a, scope, loc).map((dir) => join(dir, name, 'SKILL.md')))

function pluginStep(item, how, agent, scope, bins) {
  const { bin } = AGENTS[agent]
  if (!bins[bin]) return { kind: 'unavailable', note: `the "${bin}" command was not found on PATH` }
  if (agent === 'antigravity') {
    return { commands: [['agy', 'plugin', 'install', how.url]], note: scope === 'project' ? 'installs for all your projects' : undefined }
  }
  if (agent === 'codex') {
    return {
      commands: [['codex', 'plugin', 'marketplace', 'add', how.marketplace], ['codex', 'plugin', 'add', how.id]],
      note: scope === 'project' ? 'installs for all your projects' : undefined,
      after: how.after,
    }
  }
  const flag = ['--scope', scope === 'project' ? 'project' : 'user']
  return { commands: [['claude', 'plugin', 'marketplace', 'add', how.marketplace, ...flag], ['claude', 'plugin', 'install', how.id, ...flag]] }
}

const setups = {
  openspec({ item, agents, bins, loc }) {
    const ids = { 'claude-code': 'claude', codex: 'codex', antigravity: 'antigravity' }
    const { name, version } = item.package
    if (existsSync(join(loc.cwd, item.marker))) {
      return { kind: 'manual', text: `OpenSpec is already set up here for other agents. To add this one, run: npx ${name}@${version} init` }
    }
    return {
      // The generated skills call the "openspec" binary.
      commands: [
        ...(bins.openspec ? [] : [npmGlobal(item.package)]),
        ['npx', '-y', `${name}@${version}`, 'init', '--tools', agents.map((a) => ids[a]).join(','), '--scope', 'project', '--no-animation', '.'],
      ],
      verify: skillFiles(item.markerSkill, agents, 'project', loc),
      note: bins.openspec ? undefined : 'also installs the openspec command globally with npm',
    }
  },
  'spec-kit'({ item, agents, bins, loc }) {
    if (!bins.uvx) return { kind: 'manual', text: 'Install uv first (https://docs.astral.sh/uv/), then run bestskills again' }
    const ids = { 'claude-code': 'claude', codex: 'codex', antigravity: 'agy' }
    const specify = ['uvx', '--from', `specify-cli==${item.package.version}`, 'specify']
    const keys = agents.map((a) => ids[a])
    // An existing project keeps its setup and only gains the missing agents.
    const [first, ...rest] = existsSync(join(loc.cwd, item.marker)) ? [undefined, ...keys] : keys
    return {
      commands: [
        ...(first ? [[...specify, 'init', '--here', '--force', '--non-interactive', '--ignore-agent-tools', '--integration', first]] : []),
        ...rest.map((id) => [...specify, 'integration', 'install', id, '--force']),
      ],
      verify: skillFiles(item.markerSkill, agents, 'project', loc),
    }
  },
  bmad: ({ item, agents, loc }) => ({
    commands: [['npx', '-y', `bmad-method@${item.package.version}`, 'install', '-m', 'method', '-t', agents.join(','), '-y', '--no-telemetry']],
    verify: skillFiles('bmad', agents, 'project', loc),
    after: 'Open your agent and say "bmad setup" to finish',
  }),
  'cc-sdd'({ item, agents, loc }) {
    const flags = { 'claude-code': '--claude-skills', codex: '--codex-skills', antigravity: '--antigravity' }
    const command = (a, ...extra) => ['npx', '-y', `cc-sdd@${item.package.version}`, flags[a], ...extra]
    const existing = ['CLAUDE.md', 'AGENTS.md'].filter((f) => existsSync(join(loc.cwd, f)))
    if (existing.length) {
      return {
        kind: 'manual',
        text: `Its installer would replace your ${existing.join(' and ')}. Run it yourself and answer its question for each file: ${agents.map((a) => command(a).join(' ')).join(' ; ')}`,
      }
    }
    // "--overwrite skip" writes nothing at all in 3.1.0, so force it, with a backup.
    return {
      commands: agents.map((a) => command(a, '--overwrite', 'force', '--backup=.cc-sdd-backup')),
      verify: skillFiles('kiro-spec-init', agents, 'project', loc),
    }
  },
  context7: ({ item, agents, scope }) => ({
    commands: [[
      'npx', '-y', `ctx7@${item.package.version}`, 'setup', '--cli',
      ...agents.map((a) => ({ 'claude-code': '--claude', codex: '--codex', antigravity: '--antigravity' })[a]),
      ...(scope === 'project' ? ['-p'] : []), '-y',
    ]],
    interactive: true,
    note: 'opens a browser login',
  }),
  rtk({ agents, bins, scope }) {
    if (!bins.rtk && !bins.brew) return { kind: 'manual', text: 'Install RTK first (https://github.com/rtk-ai/rtk#installation), then run bestskills again' }
    const flags = { 'claude-code': ['--agent', 'claude'], codex: ['--codex'], antigravity: ['--agent', 'antigravity'] }
    return {
      commands: [...(bins.rtk ? [] : [['brew', 'install', 'rtk']]), ...agents.map((a) => ['rtk', 'init', '-g', ...flags[a], '--auto-patch'])],
      note: scope === 'project' ? 'sets up all your projects' : undefined,
    }
  },
}

function stepsFor(item, { ids, agents, scope, state, loc }) {
  const { bins } = state
  const steps = []
  const add = (forAgents, step) => steps.push({ item, agents: forAgents, kind: 'run', ...step })

  const pending = agents.filter((agent) => {
    const where = installedAt(item, agent, scope, state, loc)
    if (where) add([agent], { kind: 'installed', note: where === scope ? undefined : `available ${where === 'global' ? 'globally' : 'in this project'}` })
    return !where
  })
  const of = (type) => pending.filter((a) => support(item, a).type === type)

  const skills = of('skill')
  if (skills.length) {
    add(skills, { commands: [skillCommand(item, skills, scope)], verify: skillFiles(skillName(item), skills, scope, loc) })
  }
  // The skill is useless without its command, even when the skill was already there.
  if (item.path && item.binary && !bins[item.binary]) add(agents, { commands: [npmGlobal(item.package)], note: `installs the ${item.binary} command globally` })

  const setup = of('setup')
  if (setup.length) {
    const projectOnly = catalog.methods.includes(item)
    add(setup, projectOnly && scope === 'global'
      ? { kind: 'unavailable', note: 'works per project: run bestskills inside the project' }
      : setups[item.setup]({ item, agents: setup, scope, bins, loc }))
  }

  for (const agent of of('plugin')) add([agent], pluginStep(item, support(item, agent), agent, scope, bins))
  for (const agent of of('manual')) add([agent], { kind: 'manual', text: support(item, agent).text })
  for (const agent of of('unavailable')) add([agent], { kind: 'unavailable', note: support(item, agent).reason })

  const files = Map.groupBy(of('append'), (a) => instructionFile(a, scope, loc))
  for (const [file, group] of files) {
    add(group, file ? { kind: 'append', file } : { kind: 'unavailable', note: 'no global instruction file confirmed' })
  }
  const rules = items.find((i) => i.marker && i.repo === item.repo && i !== item)
  if (rules && item.path) {
    for (const step of steps.filter((s) => s.kind === 'run')) {
      const file = step.agents.map((a) => fileWithRules(rules, a, loc)).find(Boolean)
      if (file || ids.includes(rules.id)) step.note = `repeats the rules ${file ? `already in ${file}` : 'you are also adding to the instruction file'}`
    }
  }
  return steps
}

/**
 * Turns the selection into ordered steps, without side effects.
 * Methods go first because their installers may create CLAUDE.md / AGENTS.md;
 * appended rules go last so that nothing replaces them.
 */
export function buildPlan({ ids, ...context }) {
  const steps = items.filter((i) => ids.includes(i.id)).flatMap((i) => stepsFor(i, { ids, ...context }))
  return [...steps.filter((s) => s.kind !== 'append'), ...steps.filter((s) => s.kind === 'append')]
}

export const title = (step) => `${step.item.name} (${step.agents.map(agentName).join(', ')})`
