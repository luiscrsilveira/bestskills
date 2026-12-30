import { accessSync, constants, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

export const AGENTS = {
  'claude-code': { name: 'Claude Code', bin: 'claude' },
  codex: { name: 'Codex', bin: 'codex' },
  antigravity: { name: 'Antigravity', bin: 'agy' },
}

export function hasBin(name, env = process.env) {
  return (env.PATH ?? '').split(delimiter).some((dir) => {
    try {
      accessSync(join(dir, name), constants.X_OK)
      return dir !== ''
    } catch {
      return false
    }
  })
}

/** Where things live. Honours the same variables the agents use. */
export function locations(cwd = process.cwd(), env = process.env) {
  const home = env.HOME || homedir()
  return {
    cwd,
    home,
    claude: env.CLAUDE_CONFIG_DIR?.trim() || join(home, '.claude'),
    codex: env.CODEX_HOME?.trim() || join(home, '.codex'),
    gemini: join(home, '.gemini', 'config'),
  }
}

/** Every folder from which an agent loads skills in a scope. */
export function skillDirs(agent, scope, loc) {
  if (scope === 'project') return [join(loc.cwd, agent === 'claude-code' ? '.claude' : '.agents', 'skills')]
  const shared = join(loc.home, '.agents', 'skills')
  if (agent === 'claude-code') return [join(loc.claude, 'skills')]
  if (agent === 'codex') return [shared, join(loc.codex, 'skills')]
  return [shared, join(loc.gemini, 'skills')]
}

export function hasSkill(name, agent, scope, loc) {
  return skillDirs(agent, scope, loc).some((dir) => existsSync(join(dir, name, 'SKILL.md')))
}
