import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { items } from '../src/catalog.js'
import { exec, quote } from '../src/exec.js'
import { runAll } from '../src/run.js'
import { sandbox } from './helpers.js'

const item = { name: 'x' }
const node = (code) => [process.execPath, '-e', code]
const create = (file) => node(`require('fs').writeFileSync('${file}', '')`)

test('a failure in the middle does not stop later steps', async (t) => {
  const { loc } = sandbox(t)
  const results = await runAll([
    { item, kind: 'run', commands: [create('a')], verify: [['a']] },
    { item, kind: 'run', commands: [node('console.error("boom"); process.exit(3)'), create('never')] },
    { item, kind: 'run', commands: [create('c')], verify: [['missing-alternative', 'c']] },
  ], { cwd: loc.cwd })
  assert.deepEqual(results.map((r) => r.ok), [true, false, true])
  assert.match(results[1].error, /boom/)
  assert.match(results[1].retry, /never/)
})

test('exit code 0 without the expected files is a failure', async (t) => {
  const { loc } = sandbox(t)
  const [result] = await runAll([{ item, kind: 'run', commands: [node('')], verify: [['SKILL.md']] }], { cwd: loc.cwd })
  assert.equal(result.ok, false)
  assert.match(result.error, /did not create SKILL.md/)
})

test('a missing program and an unexpected prompt both fail instead of hanging', async () => {
  assert.equal((await exec(['no-such-program-xyz'])).ok, false)
  assert.equal((await exec(node('process.stdin.on("end", () => process.exit(4)).resume()'))).ok, false)
})

test('a command that never finishes is stopped, and no timer outlives a command', async () => {
  const result = await exec(node('setInterval(() => {}, 1000)'), { timeout: 300 })
  assert.equal(result.ok, false)
  assert.match(result.stderr, /stopped after 0.3 s/)
  await exec(['no-such-program-xyz'])
  assert.ok(!process.getActiveResourcesInfo().includes('Timeout'))
})

test('rules are appended and existing text is kept', async (t) => {
  const { loc } = sandbox(t)
  const rules = items.find((i) => i.id === 'karpathy-rules')
  t.mock.method(globalThis, 'fetch', async () => new Response(`# Title\n\nIntro\n\n${rules.marker}\r\nbody\n`))
  const file = join(loc.cwd, 'CLAUDE.md')
  await exec(node(`require('fs').writeFileSync('CLAUDE.md', 'MY RULES')`), { cwd: loc.cwd })
  const [result] = await runAll([{ item: rules, kind: 'append', file }], { cwd: loc.cwd })
  assert.equal(result.ok, true)
  const text = readFileSync(file, 'utf8')
  assert.ok(text.startsWith('MY RULES\n\n<!--'))
  assert.ok(text.endsWith(`${rules.marker}\nbody\n`))
  assert.doesNotMatch(text, /Intro|\r/)
})

test('quoted commands can be pasted in a shell', () => {
  assert.equal(quote(['a', 'b c', "d'e", 'x@1.0/y']), `a 'b c' 'd'\\''e' x@1.0/y`)
})
