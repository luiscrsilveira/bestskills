#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { hasBin, locations } from '../src/env.js'
import { install, orCancel, printCatalog, update } from '../src/wizard.js'

const HELP = `bestskills: set up Claude Code, Codex and Antigravity for software engineering

Usage: bestskills [command] [options]

Commands:
  (none)          Choose agents, a working method and resources, then install
  list            List every resource with a short explanation
  update          Revisit the source repositories and update what is installed
                  in this project and globally

Options:
  --check         With update: only show what changed
  --dry-run       Show the commands without running them
  -y, --yes       No questions. Install: default resources, this project, agents
                  found (Codex and Antigravity plugins are always global).
                  Update: only items without alerts
  -h, --help      Show this help
  -v, --version   Show the version`

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      check: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      yes: { type: 'boolean', short: 'y' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  })
  const [command = 'install', ...extra] = positionals
  if (values.help) return console.log(HELP)
  if (values.version) return console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version)
  if (extra.length || !['install', 'list', 'update'].includes(command)) throw new Error(`unknown command: ${positionals.join(' ')}`)
  if (values.check && command !== 'update') throw new Error('--check only works with update')
  if (command === 'list') return printCatalog()
  if (!values.yes && !values.check && !(process.stdin.isTTY && process.stdout.isTTY)) throw new Error('this needs a terminal; use --yes to run without questions')
  if (command === 'update' && !hasBin('git')) throw new Error('update needs git')
  const options = { yes: values.yes, check: values.check, dryRun: values['dry-run'], loc: locations() }
  process.exitCode = await orCancel(() => (command === 'update' ? update(options) : install(options)))
}

main().catch((e) => {
  console.error(`bestskills: ${e.message}\nRun "bestskills --help" for usage.`)
  process.exitCode = 1
})
