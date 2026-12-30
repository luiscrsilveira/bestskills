import assert from 'node:assert/strict'
import { cpSync, mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { items } from '../src/catalog.js'
import { applyUpdate, canUpdate, checkUpdates, isSafe } from '../src/update.js'
import { riskAlerts, Upstream } from '../src/upstream.js'
import { commit, git, noPlugins, sandbox, setEnv, write } from './helpers.js'

/** A local repository that answers as github.com/getsentry/skills, with two versions of find-bugs. */
function fixture(t, { archived = false, second = (dir) => write(join(dir, 'skills/find-bugs/SKILL.md'), 'two') } = {}) {
  const { root, loc } = sandbox(t)
  const repo = join(root, 'remote/getsentry/skills')
  mkdirSync(repo, { recursive: true })
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'uploadpack.allowFilter', 'true')
  write(join(repo, 'skills/find-bugs/SKILL.md'), 'one')
  write(join(repo, 'LICENSE'), 'MIT')
  const oldSha = commit(repo, 'one')
  const oldCopy = join(root, 'old')
  cpSync(join(repo, 'skills/find-bugs'), oldCopy, { recursive: true })
  second(repo)
  const newSha = commit(repo, 'two')
  setEnv(t, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.file://${root}/remote/.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/' })
  t.mock.method(globalThis, 'fetch', async () => (archived === null ? new Response('', { status: 403 }) : Response.json({ archived })))
  const upstream = new Upstream()
  t.after(() => upstream.close())
  const install = (to = join(loc.cwd, '.claude/skills/find-bugs')) => cpSync(oldCopy, to, { recursive: true })
  const lock = (file = join(loc.cwd, 'skills-lock.json'), sha = oldSha) =>
    write(file, JSON.stringify({ skills: { 'find-bugs': { source: 'getsentry/skills', commit: sha } } }))
  const check = () => checkUpdates({ loc, state: { bins: {}, plugins: noPlugins() }, upstream })
  return { loc, repo, oldSha, newSha, install, lock, check }
}

test('an old untouched skill can be updated to the new commit', async (t) => {
  const f = fixture(t)
  f.install()
  f.lock()
  const [entry, ...rest] = await f.check()
  assert.equal(rest.length, 0)
  assert.equal(entry.status, 'outdated')
  assert.ok(isSafe(entry))
  assert.ok(entry.commands[0].includes(`https://github.com/getsentry/skills/tree/${f.newSha}/skills/find-bugs`))
  assert.equal(await entry.check(), false)
  write(join(f.loc.cwd, '.claude/skills/find-bugs/SKILL.md'), 'two')
  assert.equal(await entry.check(), true)
  assert.equal((await f.check())[0].status, 'current')
})

test('an edited skill is offered but never updated by --yes', async (t) => {
  const f = fixture(t)
  f.install()
  f.lock()
  write(join(f.loc.cwd, '.claude/skills/find-bugs/SKILL.md'), 'one, edited')
  const [entry] = await f.check()
  assert.equal(entry.status, 'edited')
  assert.equal(canUpdate(entry), true)
  assert.equal(isSafe(entry), false)
})

test('global edits are found too, and links are not counted twice', async (t) => {
  const f = fixture(t)
  const shared = join(f.loc.home, '.agents/skills/find-bugs')
  f.install(shared)
  f.lock(join(f.loc.home, '.agents/.skill-lock.json'))
  mkdirSync(join(f.loc.claude, 'skills'), { recursive: true })
  symlinkSync(shared, join(f.loc.claude, 'skills/find-bugs'))
  let entries = await f.check()
  assert.equal(entries.length, 1)
  assert.equal(entries[0].status, 'outdated')
  assert.deepEqual(entries[0].commands[0].filter((_, i, all) => all[i - 1] === '-a'), ['claude-code', 'codex'])
  assert.ok(entries[0].commands[0].includes('-g'))
  write(join(shared, 'extra.md'), 'mine')
  entries = await f.check()
  assert.equal(entries[0].status, 'edited')
})

test('a skill without a lock and with unknown content is not touched by --yes', async (t) => {
  const f = fixture(t)
  write(join(f.loc.cwd, '.claude/skills/find-bugs/SKILL.md'), 'from somewhere')
  const [entry] = await f.check()
  assert.equal(entry.status, 'unknown')
  assert.equal(isSafe(entry), false)
})

test('new scripts, licence changes and archived repositories raise alerts', async (t) => {
  const f = fixture(t, {
    archived: true,
    second(dir) {
      write(join(dir, 'skills/find-bugs/scripts/run.sh'), 'echo', 0o755)
      write(join(dir, 'LICENSE'), 'Other')
      write(join(dir, 'skills/other/x.sh'), 'unrelated')
    },
  })
  f.install()
  f.lock()
  const [entry] = await f.check()
  const alerts = entry.alerts.join('\n')
  assert.match(alerts, /license file changed: LICENSE/)
  assert.match(alerts, /new script or hook: skills\/find-bugs\/scripts\/run\.sh/)
  assert.match(alerts, /archived/)
  assert.doesNotMatch(alerts, /other/)
  assert.equal(isSafe(entry), false)
})

test('a check that cannot run is reported as unknown, not as clean', async (t) => {
  const f = fixture(t, { archived: null })
  f.install()
  f.lock()
  const [entry] = await f.check()
  assert.match(entry.alerts[0], /could not check whether the repository is archived/)
  assert.equal(isSafe(entry), false)
})

test('an unreachable repository is an error for that item only', async (t) => {
  const f = fixture(t)
  f.install()
  f.lock()
  write(join(f.loc.cwd, '.claude/skills/iterate-pr/SKILL.md'), 'x')
  write(join(f.loc.cwd, '.claude/skills/security-and-hardening/SKILL.md'), 'x')
  const byName = Object.fromEntries((await f.check()).map((e) => [e.name, e]))
  assert.equal(byName['security-and-hardening'].status, 'error')
  assert.equal(canUpdate(byName['security-and-hardening']), false)
  assert.equal(byName['find-bugs'].status, 'outdated')
})

test('risk rules', () => {
  const change = (file, status = 'A', executable = false) => ({ file, status, executable })
  assert.deepEqual(riskAlerts([change('skills/x/SKILL.md', 'M'), change('tests/a.py'), change('old.sh', 'D')]), [])
  assert.equal(riskAlerts([change('hooks/hooks.json', 'M')]).length, 1)
  assert.equal(riskAlerts([change('bin/tool', 'A', true)]).length, 1)
  assert.equal(riskAlerts([change('.mcp.json')]).length, 1)
})

test('the reviewed commit is a valid baseline for copies without a lock', () => {
  assert.ok(items.filter((i) => i.path).every((i) => i.sha))
})

test('an update that changes nothing is not reported as done', async () => {
  const commands = [[process.execPath, '-e', '']]
  assert.equal((await applyUpdate({ commands, check: async () => true }, {})).ok, true)
  const result = await applyUpdate({ commands, check: async () => false, stale: 'no new version' }, {})
  assert.deepEqual([result.ok, result.error], [false, 'no new version'])
})
