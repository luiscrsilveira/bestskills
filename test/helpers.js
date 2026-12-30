import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { locations } from '../src/env.js'

export const ALL = ['claude-code', 'codex', 'antigravity']

export function sandbox(t) {
  const root = mkdtempSync(join(tmpdir(), 'bestskills-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cwd = join(root, 'project')
  const home = join(root, 'home')
  mkdirSync(cwd)
  mkdirSync(home)
  return { root, loc: locations(cwd, { HOME: home }) }
}

export const noPlugins = () => ({ 'claude-code': [], codex: [], antigravity: [] })
export const allBins = { claude: true, codex: true, agy: true, git: true, uvx: true, npm: true, brew: true, rtk: true }

export function write(file, text, mode) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
  if (mode) chmodSync(file, mode)
}

export const git = (dir, ...args) =>
  execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()

export function commit(dir, message) {
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', message)
  return git(dir, 'rev-parse', 'HEAD')
}

export function setEnv(t, values) {
  const old = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]))
  Object.assign(process.env, values)
  t.after(() => {
    for (const [k, v] of Object.entries(old)) v === undefined ? delete process.env[k] : (process.env[k] = v)
  })
}
