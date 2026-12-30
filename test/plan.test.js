import assert from 'node:assert/strict'
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { catalog, items, support } from '../src/catalog.js'
import { quote } from '../src/exec.js'
import { buildPlan } from '../src/plan.js'
import { ALL, allBins, noPlugins, sandbox, write } from './helpers.js'

const plan = (loc, ids, extra = {}) =>
  buildPlan({ ids, agents: ALL, scope: 'project', state: { bins: allBins, plugins: noPlugins(), ...extra.state }, loc, ...extra.options })
const commands = (steps) => steps.flatMap((s) => s.commands ?? []).map(quote)

test('every catalog item is explained and covers the three agents', () => {
  assert.equal(new Set(items.map((i) => i.id)).size, items.length)
  for (const item of items) {
    for (const field of ['name', 'description', 'context', 'license', 'repo']) assert.ok(item[field], `${item.id}.${field}`)
    for (const agent of ALL) assert.ok(support(item, agent)?.type, `${item.id} on ${agent}`)
    if (item.sha) assert.match(item.sha, /^[0-9a-f]{40}$/)
    if (item.group) assert.ok(catalog.groups.includes(item.group), item.id)
  }
  assert.ok(catalog.methods.every((m) => !m.default), 'no working method is preselected')
})

test('every item yields a step for each agent, in both scopes', (t) => {
  const { loc } = sandbox(t)
  for (const scope of ['project', 'global']) {
    for (const item of items) {
      const covered = plan(loc, [item.id], { options: { scope } }).flatMap((s) => s.agents)
      assert.deepEqual([...new Set(covered)].sort(), [...ALL].sort(), `${item.id} ${scope}`)
    }
  }
})

test('skills are pinned to the reviewed commit and grouped in one command', (t) => {
  const { loc } = sandbox(t)
  const item = items.find((i) => i.id === 'find-bugs')
  const url = `https://github.com/getsentry/skills/tree/${item.sha}/skills/find-bugs`
  assert.deepEqual(commands(plan(loc, ['find-bugs'])), [`npx -y skills@1.13.1 add ${url} -a claude-code -a codex -a antigravity -y`])
  assert.match(commands(plan(loc, ['find-bugs'], { options: { scope: 'global' } }))[0], / -g -y$/)
})

test('plugins follow the scope, and global-only agents are flagged', (t) => {
  const { loc } = sandbox(t)
  const steps = plan(loc, ['ponytail'])
  assert.ok(commands(steps).includes('claude plugin install ponytail@ponytail --scope project'))
  assert.ok(commands(plan(loc, ['ponytail'], { options: { scope: 'global' } })).includes('claude plugin install ponytail@ponytail --scope user'))
  assert.deepEqual(steps.filter((s) => s.note).map((s) => s.agents[0]), ['codex', 'antigravity'])
})

test('a missing agent command is reported, not run', (t) => {
  const { loc } = sandbox(t)
  const steps = plan(loc, ['ponytail'], { state: { bins: { ...allBins, codex: false } } })
  assert.equal(steps.find((s) => s.agents[0] === 'codex').kind, 'unavailable')
})

test('a plugin from another marketplace counts as installed', (t) => {
  const { loc } = sandbox(t)
  const plugins = { ...noPlugins(), 'claude-code': [{ name: 'superpowers', id: 'superpowers@superpowers-marketplace', scope: 'user' }] }
  const step = plan(loc, ['superpowers'], { state: { plugins } }).find((s) => s.agents[0] === 'claude-code')
  assert.equal(step.kind, 'installed')
})

test('installed skills are skipped, also through a linked folder', (t) => {
  const { loc } = sandbox(t)
  write(join(loc.cwd, '.claude/skills/find-bugs/SKILL.md'), 'x')
  mkdirSync(join(loc.cwd, '.agents'))
  symlinkSync('../.claude/skills', join(loc.cwd, '.agents/skills'))
  assert.deepEqual(plan(loc, ['find-bugs']).map((s) => s.kind), ['installed', 'installed', 'installed'])
})

test('cc-sdd never runs over an existing instruction file', (t) => {
  const { loc } = sandbox(t)
  assert.equal(plan(loc, ['cc-sdd'])[0].kind, 'run')
  write(join(loc.cwd, 'CLAUDE.md'), 'my rules')
  const [step] = plan(loc, ['cc-sdd'])
  assert.equal(step.kind, 'manual')
  assert.doesNotMatch(step.text, /force/)
})

test('frameworks run once per project and never globally', (t) => {
  const { loc } = sandbox(t)
  const methods = ['openspec', 'spec-kit', 'bmad', 'cc-sdd']
  for (const id of methods) assert.equal(plan(loc, [id], { options: { scope: 'global' } })[0].kind, 'unavailable', id)
  write(join(loc.cwd, 'openspec/config.yaml'), 'x')
  write(join(loc.cwd, '.claude/skills/openspec-propose/SKILL.md'), 'x')
  assert.deepEqual(plan(loc, ['openspec']).map((s) => s.kind), ['installed', 'manual'])
})

test('an existing Spec Kit project only gains the missing agents', (t) => {
  const { loc } = sandbox(t)
  write(join(loc.cwd, '.specify/integration.json'), '{}')
  write(join(loc.cwd, '.claude/skills/speckit-specify/SKILL.md'), 'x')
  const run = commands(plan(loc, ['spec-kit']))
  assert.equal(run.length, 2)
  assert.ok(run.every((c) => /integration install (codex|agy) --force$/.test(c)))
})

test('the playwright command is installed even when the skill is already there', (t) => {
  const { loc } = sandbox(t)
  for (const d of ['.claude', '.agents']) write(join(loc.cwd, d, 'skills/playwright-cli/SKILL.md'), 'x')
  assert.deepEqual(commands(plan(loc, ['playwright-cli'])), ['npm install -g @playwright/cli@0.1.27'])
  const bins = { ...allBins, 'playwright-cli': true }
  assert.deepEqual(commands(plan(loc, ['playwright-cli'], { state: { bins } })), [])
})

test('Karpathy warns when the same rules are already in the instruction file', (t) => {
  const { loc } = sandbox(t)
  const note = (ids) => plan(loc, ids).find((s) => s.item.id === 'karpathy' && s.agents.includes('claude-code')).note
  assert.equal(note(['karpathy']), undefined)
  assert.match(note(['karpathy', 'karpathy-rules']), /repeats the rules/)
  write(join(loc.claude, 'CLAUDE.md'), '## 1. Think Before Coding')
  assert.match(note(['karpathy']), /already in .*CLAUDE\.md/)
})

test('appended rules come last and are not repeated', (t) => {
  const { loc } = sandbox(t)
  assert.equal(plan(loc, ['karpathy-rules', 'openspec', 'find-bugs']).at(-1).kind, 'append')
  write(join(loc.cwd, 'CLAUDE.md'), '# Mine\n\n## 1. Think Before Coding\n')
  const steps = plan(loc, ['karpathy-rules'])
  assert.equal(steps.find((s) => s.agents.includes('claude-code')).kind, 'installed')
  assert.equal(steps.find((s) => s.agents.includes('codex')).file, join(loc.cwd, 'AGENTS.md'))
})
