import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { exec, quote, tail } from './exec.js'

const ruleCache = new Map()

/** The rules text at the reviewed commit, without its own title. */
export async function fetchRules(item) {
  const url = `https://raw.githubusercontent.com/${item.repo}/${item.sha}/${item.file}`
  if (!ruleCache.has(url)) {
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000) })
    if (!res.ok) throw new Error(`${url} answered ${res.status}`)
    const text = (await res.text()).replaceAll('\r', '')
    ruleCache.set(url, text.slice(text.indexOf(item.marker)).trim())
  }
  return ruleCache.get(url)
}

async function append(step) {
  const rules = await fetchRules(step.item)
  const current = existsSync(step.file) ? readFileSync(step.file, 'utf8') : ''
  mkdirSync(dirname(step.file), { recursive: true })
  const gap = current === '' ? '' : current.endsWith('\n') ? '\n' : '\n\n'
  appendFileSync(step.file, `${gap}<!-- ${step.item.name}: https://github.com/${step.item.repo} (${step.item.license}) -->\n\n${rules}\n`)
}

/** Runs one step. Exit code 0 is not proof: expected files are checked too. */
export async function runStep(step, { cwd }) {
  if (step.kind === 'append') {
    try {
      await append(step)
      return { ok: true }
    } catch (e) {
      return { ok: false, error: e.message, retry: `append the rules to ${step.file} by running bestskills again` }
    }
  }
  for (const [i, argv] of step.commands.entries()) {
    const result = await exec(argv, { cwd, interactive: step.interactive })
    if (!result.ok) return { ok: false, error: tail(result) || 'the command failed', retry: step.commands.slice(i).map(quote).join(' && ') }
  }
  const missing = (step.verify ?? []).filter((options) => !options.some((file) => existsSync(resolve(cwd, file))))
  if (missing.length) {
    return { ok: false, error: `finished without errors, but did not create ${missing.map((o) => o[0]).join(', ')}`, retry: step.commands.map(quote).join(' && ') }
  }
  return { ok: true }
}

/** Runs every step, never stopping at a failure. */
export async function runAll(steps, { cwd, onStart = () => {}, onEnd = () => {} }) {
  const results = []
  for (const step of steps) {
    onStart(step)
    const result = { step, ...(await runStep(step, { cwd })) }
    results.push(result)
    onEnd(result)
  }
  return results
}
