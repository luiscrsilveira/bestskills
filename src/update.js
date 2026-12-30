import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { catalog, items, skillName } from './catalog.js'
import { AGENTS } from './env.js'
import { exec, quote, tail } from './exec.js'
import { skillCommand } from './plan.js'
import { archivedAlert, containsSkills, localTree, marketplaceManifest, packageUpdate, riskAlerts, sameTree } from './upstream.js'

const short = (sha) => sha?.slice(0, 7)
const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/*
 * An entry is one installed thing:
 *   status    current | outdated | edited | unknown | manual | error
 *   alerts    reasons to look before updating; "--yes" skips entries that have any
 *   commands  what an update runs
 *   check     async test that the update really landed; exit code 0 is not proof
 */

/** "skills check" always calls a pinned skill up to date and misses global edits, so compare with git. */
async function skillEntries(loc, upstream) {
  const places = [
    ['project', 'claude-code', join(loc.cwd, '.claude/skills')],
    ['project', 'codex', join(loc.cwd, '.agents/skills')],
    ['global', 'claude-code', join(loc.claude, 'skills')],
    ['global', 'codex', join(loc.home, '.agents/skills')],
    ['global', 'antigravity', join(loc.gemini, 'skills')],
  ]
  const locks = {
    project: readJson(join(loc.cwd, 'skills-lock.json'))?.skills ?? {},
    global: readJson(join(loc.home, '.agents/.skill-lock.json'))?.skills ?? {},
  }
  const found = new Map()
  for (const item of items.filter((i) => i.path)) {
    for (const [scope, agent, dir] of places) {
      if (!existsSync(join(dir, skillName(item), 'SKILL.md'))) continue
      const real = realpathSync(join(dir, skillName(item)))
      // The same folder reached through links, or a project folder that is the home folder.
      const entry = found.get(real) ?? { item, scope, agents: [], dir: real }
      if (entry.scope === scope) entry.agents.push(agent)
      found.set(real, entry)
    }
  }
  return Promise.all([...found.values()].map((e) => skillEntry(e, locks[e.scope][skillName(e.item)], upstream)))
}

async function skillEntry({ item, scope, agents, dir }, lock, upstream) {
  const { repo, path } = item
  const entry = { name: skillName(item), repo, where: `${scope}: ${dir}`, alerts: [] }
  try {
    const head = await upstream.head(repo)
    const target = await upstream.tree(repo, head, path)
    const local = localTree(dir)
    if (sameTree(local, target)) return { ...entry, status: 'current', from: short(head) }

    const locked = lock?.source === repo ? lock.commit : undefined
    let base
    for (const sha of new Set([locked, item.sha])) {
      if (sha && (await upstream.has(repo, sha)) && sameTree(local, await upstream.tree(repo, sha, path).catch(() => new Map()))) {
        base = sha
        break
      }
    }
    const update = {
      to: short(head),
      commands: [skillCommand(item, agents, scope, head)],
      check: async () => sameTree(localTree(dir), target),
    }
    if (!base) {
      const why = locked ? 'you edited it; updating replaces your changes' : 'edited, or installed from a version that could not be identified; updating replaces it'
      return { ...entry, ...update, status: locked ? 'edited' : 'unknown', from: short(locked), alerts: [why] }
    }
    const changes = await upstream.changes(repo, base, head, path)
    return { ...entry, ...update, status: 'outdated', from: short(base), changes, alerts: riskAlerts(changes) }
  } catch (e) {
    return { ...entry, status: 'error', alerts: [e.message] }
  }
}

const pluginNames = new Map(items.flatMap((item) => Object.values(item.install ?? {})
  .filter((how) => how.type === 'plugin')
  .map((how) => [how.id?.split('@')[0] ?? item.id, item])))

/** Finds which commit a Claude Code marketplace currently serves for a plugin. */
async function servedCommit(name, marketplace, upstream) {
  if (marketplace?.source !== 'github') return null
  const plugin = (await marketplaceManifest(marketplace.repo)).plugins.find((p) => p.name === name)
  if (typeof plugin?.source === 'string') return { repo: marketplace.repo, sha: await upstream.head(marketplace.repo), path: plugin.source.replace(/^\.\/?/, '') }
  const repo = plugin?.source.repo ?? plugin?.source.url?.match(/github\.com\/([^/]+\/[^/]+?)(\.git)?$/)?.[1]
  if (!repo) return null
  return { repo, sha: plugin.source.sha ?? (await upstream.head(repo)), path: plugin.source.path ?? '' }
}

async function claudePlugins(loc, upstream) {
  const readInstalled = () => readJson(join(loc.claude, 'plugins/installed_plugins.json'))?.plugins ?? {}
  const installed = readInstalled()
  const marketplaces = readJson(join(loc.claude, 'plugins/known_marketplaces.json')) ?? {}
  const wanted = Object.entries(installed).flatMap(([id, list]) => {
    const [name, marketplace] = id.split('@')
    if (!pluginNames.has(name)) return []
    return list.filter((p) => p.scope === 'user' || p.projectPath === loc.cwd).map((p) => ({ id, name, marketplace, ...p }))
  })
  return Promise.all(wanted.map(async ({ id, name, marketplace, scope, version, gitCommitSha: base }) => {
    const entry = {
      name, repo: pluginNames.get(name).repo, where: `Claude Code plugin, ${scope} scope`, from: version, alerts: [],
      commands: [['claude', 'plugin', 'marketplace', 'update', marketplace], ['claude', 'plugin', 'update', id, '--scope', scope]],
    }
    try {
      const served = await servedCommit(name, marketplaces[marketplace]?.source, upstream)
      if (!served) return { ...entry, status: 'unknown', alerts: [`installed from "${marketplace}", which cannot be compared`] }
      if (served.sha === base) return { ...entry, status: 'current' }
      const update = {
        ...entry, status: 'outdated', from: base ? short(base) : version, to: short(served.sha),
        // Claude Code compares version numbers, so new commits without a new version are not installed.
        check: async () => readInstalled()[id]?.some((p) => p.scope === scope && (p.gitCommitSha ? p.gitCommitSha !== base : p.version !== version)),
        stale: 'the plugin did not change: its authors have not released a new version yet',
      }
      if (!base || !(await upstream.has(served.repo, base)) || !(await upstream.has(served.repo, served.sha))) {
        return { ...update, status: 'unknown', alerts: ['the installed commit is unknown, so changes cannot be listed'] }
      }
      const changes = await upstream.changes(served.repo, base, served.sha, served.path)
      return changes.length ? { ...update, changes, alerts: riskAlerts(changes) } : { ...entry, status: 'current' }
    } catch (e) {
      return { ...entry, status: 'error', commands: undefined, alerts: [e.message] }
    }
  }))
}

/** Codex and Antigravity do not record a commit, so only "same as latest" can be proven. */
async function otherPlugins(agent, state, loc, upstream) {
  return Promise.all(state.plugins[agent].filter((p) => pluginNames.has(p.name)).map(async (p) => {
    const item = pluginNames.get(p.name)
    const how = item.install[agent]
    const codex = agent === 'codex'
    const entry = { name: p.name, repo: item.repo, where: `${AGENTS[agent].name} plugin`, from: p.version, alerts: [] }
    if (how?.type !== 'plugin') return { ...entry, status: 'manual', alerts: [how?.text ?? 'update it inside the agent'] }
    entry.commands = codex
      ? [['codex', 'plugin', 'marketplace', 'upgrade', p.marketplace], ['codex', 'plugin', 'add', p.id]]
      : [['agy', 'plugin', 'install', how.url]]
    try {
      const head = await upstream.head(item.repo)
      const dir = codex ? join(loc.codex, 'plugins/cache', p.marketplace, p.name, p.version) : p.path
      const target = await upstream.tree(item.repo, head, how.path)
      if (containsSkills(dir, target)) return { ...entry, status: 'current' }
      // Codex keeps each version in its own folder.
      const check = async () => {
        const folder = codex ? join(loc.codex, 'plugins/cache', p.marketplace, p.name) : null
        return (folder ? readdirSync(folder).map((v) => join(folder, v)) : [dir]).some((d) => containsSkills(d, target))
      }
      return { ...entry, check, status: 'unknown', to: short(head), alerts: ['differs from the latest version; the installed commit is not recorded, so changes cannot be listed'] }
    } catch (e) {
      return { ...entry, status: 'error', commands: undefined, alerts: [e.message] }
    }
  }))
}

const version = async (argv, pattern = /(\d+\.\d+\.\d+)/) => (await exec(argv, { timeout: 60_000 })).stdout.match(pattern)?.[1]

/** Frameworks and binaries, versioned by npm or PyPI. */
async function packageEntries(loc, state) {
  const get = (id) => items.find((i) => i.id === id)
  const inProject = (skill) => ['.claude', '.agents'].some((d) => existsSync(join(loc.cwd, d, 'skills', skill, 'SKILL.md')))
  const tasks = []
  const add = (id, current, commands) => tasks.push({ item: get(id), current, commands })

  if (existsSync(join(loc.cwd, get('openspec').marker))) {
    add('openspec', state.bins.openspec ? version(['openspec', '--version']) : undefined, (v) => [
      ['npm', 'install', '-g', `@fission-ai/openspec@${v}`],
      ['npx', '-y', `@fission-ai/openspec@${v}`, 'update', '.'],
    ])
  }
  const specKit = readJson(join(loc.cwd, get('spec-kit').marker))
  if (specKit) {
    add('spec-kit', specKit.version, (v) => specKit.installed_integrations.map((id) => ['uvx', '--from', `specify-cli==${v}`, 'specify', 'integration', 'upgrade', id]))
  }
  if (inProject('bmad')) {
    add('bmad', version(['npx', '-y', `bmad-method@${get('bmad').package.version}`, 'status', '-d', loc.cwd], /BMad Core Tools (\d+\.\d+\.\d+)/), (v) => [['npx', '-y', `bmad-method@${v}`, 'update', '-y', '--no-telemetry']])
  }
  if (state.bins['playwright-cli']) {
    add('playwright-cli', version(['playwright-cli', '--version']), (v) => [['npm', 'install', '-g', `@playwright/cli@${v}`]])
  }
  const entries = await Promise.all(tasks.map(async ({ item, current, commands }) => {
    const entry = { name: item.package.name, repo: item.repo, where: catalog.methods.includes(item) ? 'project framework' : 'global command', alerts: [] }
    try {
      const from = await current
      const { latest, alerts } = await packageUpdate(item.package, from)
      if (from === latest) return { ...entry, status: 'current', from }
      if (!from) alerts.push('the installed version is not recorded')
      return { ...entry, status: from ? 'outdated' : 'unknown', from, to: latest, alerts, commands: commands(latest) }
    } catch (e) {
      return { ...entry, status: 'error', alerts: [e.message] }
    }
  }))
  if (inProject(get('cc-sdd').markerSkill)) {
    entries.push({ name: 'cc-sdd', repo: get('cc-sdd').repo, where: 'project framework', status: 'manual', alerts: ['it records no version and its installer replaces files; run it yourself: npx cc-sdd@latest'] })
  }
  return entries
}

/** Revisits the source of everything from the catalog found in this project and in the global scope. */
export async function checkUpdates({ loc, state, upstream }) {
  const entries = (await Promise.all([
    skillEntries(loc, upstream),
    claudePlugins(loc, upstream),
    otherPlugins('codex', state, loc, upstream),
    otherPlugins('antigravity', state, loc, upstream),
    packageEntries(loc, state),
  ])).flat()
  const repos = [...new Set(entries.map((e) => e.repo))]
  const archived = new Map(await Promise.all(repos.map(async (r) => [r, await archivedAlert(r)])))
  for (const entry of entries) if (archived.get(entry.repo)) entry.alerts.push(archived.get(entry.repo))
  return entries
}

export const canUpdate = (entry) => Boolean(entry.commands) && entry.status !== 'current'
export const isSafe = (entry) => canUpdate(entry) && entry.status === 'outdated' && entry.alerts.length === 0

export async function applyUpdate(entry, { cwd }) {
  for (const [i, argv] of entry.commands.entries()) {
    const result = await exec(argv, { cwd })
    if (!result.ok) return { ok: false, error: tail(result) || 'the command failed', retry: entry.commands.slice(i).map(quote).join(' && ') }
  }
  if (entry.check && !(await entry.check())) return { ok: false, error: entry.stale ?? 'the files still differ from the new version', retry: entry.commands.map(quote).join(' && ') }
  return { ok: true }
}
