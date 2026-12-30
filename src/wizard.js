import * as p from '@clack/prompts'
import { catalog, support } from './catalog.js'
import { detect } from './detect.js'
import { AGENTS } from './env.js'
import { quote } from './exec.js'
import { buildPlan, title } from './plan.js'
import { fetchRules, runAll } from './run.js'
import { applyUpdate, canUpdate, checkUpdates, isSafe } from './update.js'
import { Upstream } from './upstream.js'

class Cancelled extends Error {}

const ask = async (prompt) => {
  const answer = await prompt
  if (p.isCancel(answer)) throw new Cancelled()
  return answer
}

/** Ctrl+C or Esc at any question leaves everything untouched. */
export async function orCancel(run) {
  try {
    return await run()
  } catch (e) {
    if (!(e instanceof Cancelled)) throw e
    p.cancel('Cancelled. Nothing was changed.')
    return 130
  }
}

const describe = (item) => [
  item.description,
  `Context: ${item.context}`,
  item.bestFor && `Best for: ${item.bestFor}`,
  item.warning && `Note: ${item.warning}`,
].filter(Boolean).join('\n')

const describeAll = (list) => list.map((i) => `${i.name}\n${describe(i).replace(/^/gm, '  ')}`).join('\n\n')

export function printCatalog() {
  const agents = Object.keys(AGENTS)
  const show = (item) => {
    console.log(`\n  ${item.name}${item.default ? '  [selected by default]' : ''}`)
    console.log(describe(item).replace(/^/gm, '    '))
    const notes = agents.map((a) => {
      const { type } = support(item, a)
      return `${AGENTS[a].name}: ${type === 'manual' ? 'manual step' : type === 'unavailable' ? 'not available' : 'yes'}`
    })
    console.log(`    ${notes.join(' | ')}`)
    console.log(`    ${item.license} | https://github.com/${item.repo}`)
  }
  console.log('WORKING METHOD (choose one or none)')
  catalog.methods.forEach(show)
  for (const group of catalog.groups) {
    console.log(`\n${group.toUpperCase()}`)
    catalog.resources.filter((i) => i.group === group).forEach(show)
  }
  console.log(`\nSkills are pinned to commits reviewed on ${catalog.reviewed}. Plugins install their current version.`)
}

async function choose(state) {
  const agents = await ask(p.multiselect({
    message: 'Which coding agents do you want to set up?',
    options: Object.entries(AGENTS).map(([value, a]) => ({ value, label: a.name, hint: state.bins[a.bin] ? 'found' : 'not found' })),
    initialValues: Object.keys(AGENTS).filter((id) => state.bins[AGENTS[id].bin]),
    required: true,
  }))
  const scope = await ask(p.select({
    message: 'Where should it apply?',
    options: [
      { value: 'project', label: 'This project', hint: process.cwd() },
      { value: 'global', label: 'All my projects' },
    ],
  }))
  p.note(describeAll(catalog.methods), 'Working methods', { format: (l) => l })
  const method = await ask(p.select({
    message: 'Pick a working method. They add tokens and pay off mostly in larger or vaguer work.',
    options: [
      { value: 'none', label: 'None', hint: 'bug fixes, refactors, small tasks' },
      ...catalog.methods.map((m) => ({ value: m.id, label: m.name, hint: m.bestFor })),
    ],
  }))
  p.note(describeAll(catalog.resources), 'Resources', { format: (l) => l })
  const resources = await ask(p.groupMultiselect({
    message: 'Pick the resources (space marks or unmarks)',
    options: Object.fromEntries(catalog.groups.map((g) => [g, catalog.resources.filter((i) => i.group === g).map((i) => ({ value: i.id, label: i.name, hint: i.context }))])),
    initialValues: catalog.resources.filter((i) => i.default).map((i) => i.id),
    required: false,
    selectableGroups: false,
  }))
  return { agents, scope, ids: [...(method === 'none' ? [] : [method]), ...resources] }
}

function defaults(state) {
  const agents = Object.keys(AGENTS).filter((id) => state.bins[AGENTS[id].bin])
  return { agents, scope: 'project', ids: catalog.resources.filter((i) => i.default).map((i) => i.id) }
}

async function showPlan(steps) {
  const lines = []
  for (const step of steps) {
    const mark = { run: '+', append: '+', installed: '=', manual: '!', unavailable: '-' }[step.kind]
    const state = { installed: 'already installed', manual: 'manual step', unavailable: 'not available' }[step.kind]
    lines.push(`${mark} ${title(step)}${state ? `: ${state}` : ''}${step.note ? ` (${step.note})` : ''}`)
    if (step.commands) lines.push(...step.commands.map((c) => `    ${quote(c)}`))
    if (step.text) lines.push(`    ${step.text}`)
    if (step.kind === 'append') {
      lines.push(`    appends to ${step.file}:`)
      const rules = await fetchRules(step.item).catch((e) => `(could not load the text: ${e.message})`)
      lines.push(...rules.split('\n').map((l) => `    | ${l}`))
    }
  }
  p.log.message(lines.join('\n'))
}

function report(results) {
  const failed = results.filter((r) => !r.ok)
  for (const r of failed) p.log.error(`${r.name}\n${r.error}\nTry again with: ${r.retry}`)
  p.log.info(`${results.length - failed.length} done, ${failed.length} failed`)
  return failed.length ? 1 : 0
}

async function runWithProgress(jobs) {
  const results = []
  for (const { name, interactive, run } of jobs) {
    // An interactive command needs the terminal for itself.
    const spin = interactive || !process.stdout.isTTY ? null : p.spinner()
    if (spin) spin.start(name)
    else p.log.step(name)
    const result = { name, ...(await run()) }
    if (spin) result.ok ? spin.stop(name) : spin.error(`${name}: failed`)
    else p.log[result.ok ? 'success' : 'error'](`${name}: ${result.ok ? 'done' : 'failed'}`)
    results.push(result)
  }
  return report(results)
}

export async function install({ yes, dryRun, loc }) {
  p.intro('bestskills: set up your coding agents for software engineering')
  const state = await detect(loc)
  const choice = yes ? defaults(state) : await choose(state)
  if (!choice.agents.length) {
    p.log.error('No supported agent found on PATH (claude, codex, agy).')
    return 1
  }
  if (!choice.ids.length) {
    p.outro('Nothing selected.')
    return 0
  }
  // Without someone at the keyboard, a browser login would never finish.
  const steps = buildPlan({ ...choice, state, loc }).map((s) => (yes && s.interactive ? { ...s, kind: 'manual', commands: undefined, text: `Needs you: ${s.commands.map(quote).join(' && ')}` } : s))
  await showPlan(steps)
  const runnable = steps.filter((s) => s.kind === 'run' || s.kind === 'append')
  if (dryRun || !runnable.length) {
    p.outro(dryRun ? 'Dry run: nothing was changed.' : 'Nothing left to install.')
    return 0
  }
  if (!yes && !(await ask(p.confirm({ message: `Run ${runnable.length} step(s)?` })))) throw new Cancelled()
  const code = await runWithProgress(runnable.map((step) => ({
    name: title(step),
    interactive: step.interactive,
    run: async () => (await runAll([step], { cwd: loc.cwd }))[0],
  })))
  const todo = steps.flatMap((s) => (s.kind === 'manual' ? [`${title(s)}: ${s.text}`] : s.after ? [`${title(s)}: ${s.after}`] : []))
  if (todo.length) p.log.warn(`Left for you:\n${todo.join('\n')}`)
  p.outro('Restart your agents to load the changes. Later, run "bestskills update".')
  return code
}

const versions = (e) => (e.to ? `${e.from ?? '?'} -> ${e.to}` : (e.from ?? ''))

function showEntries(entries) {
  const labels = { current: 'up to date', outdated: 'update available', edited: 'edited by you', unknown: 'cannot compare', manual: 'manual update', error: 'check failed' }
  for (const [status, label] of Object.entries(labels)) {
    const group = entries.filter((e) => e.status === status)
    if (!group.length) continue
    p.log.message(`${label.toUpperCase()}\n${group.map((e) => [
      `  ${e.name} ${versions(e)}  (${e.where})`,
      ...(e.changes ? [`    ${e.changes.length} file(s) changed: ${e.changes.slice(0, 5).map((c) => c.file).join(', ')}${e.changes.length > 5 ? ', ...' : ''}`] : []),
      ...e.alerts.map((a) => `    ! ${a}`),
    ].join('\n')).join('\n')}`)
  }
}

export async function update({ yes, check, dryRun, loc }) {
  p.intro('bestskills update')
  const upstream = new Upstream()
  try {
    p.log.step('Revisiting the source repositories...')
    const entries = await checkUpdates({ loc, state: await detect(loc), upstream })
    if (!entries.length) {
      p.outro('Nothing from the catalog is installed here or globally.')
      return 0
    }
    showEntries(entries)
    const available = entries.filter(canUpdate)
    const failedChecks = entries.some((e) => e.status === 'error') ? 1 : 0
    if (check || !available.length) {
      p.outro(check ? 'Check only: nothing was changed.' : 'Nothing to update.')
      return failedChecks
    }
    const picked = yes ? available.filter(isSafe) : await ask(p.multiselect({
      message: 'What should be updated? Items with alerts start unmarked.',
      options: available.map((e) => ({ value: e, label: `${e.name} ${versions(e)}`, hint: e.alerts.length ? `${e.alerts.length} alert(s), ${e.where}` : e.where })),
      initialValues: available.filter(isSafe),
      required: false,
    }))
    if (yes && picked.length < available.length) {
      p.log.warn(`Left pending because of alerts:\n${available.filter((e) => !picked.includes(e)).map((e) => `  ${e.name} (${e.where})`).join('\n')}`)
    }
    if (dryRun || !picked.length) {
      if (picked.length) p.log.message(picked.flatMap((e) => e.commands.map(quote)).join('\n'))
      p.outro(dryRun ? 'Dry run: nothing was changed.' : 'Nothing updated.')
      return failedChecks
    }
    const code = await runWithProgress(picked.map((e) => ({ name: `${e.name} (${e.where})`, run: () => applyUpdate(e, { cwd: loc.cwd }) })))
    p.outro('Restart your agents to load the changes.')
    return code || failedChecks
  } finally {
    upstream.close()
  }
}
