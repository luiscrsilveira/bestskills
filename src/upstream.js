import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exec, tail } from './exec.js'

/** Read-only views of GitHub repositories: full history and file lists, no file contents. */
export class Upstream {
  #dir = mkdtempSync(join(tmpdir(), 'bestskills-'))
  #repos = new Map()

  open(repo) {
    if (!this.#repos.has(repo)) this.#repos.set(repo, this.#clone(repo))
    return this.#repos.get(repo)
  }

  async #clone(repo) {
    const dir = join(this.#dir, repo.replace('/', '__'))
    const result = await exec(['git', 'clone', '-q', '--filter=blob:none', '--no-checkout', `https://github.com/${repo}`, dir])
    if (!result.ok) throw new Error(`could not read github.com/${repo}: ${tail(result, 1)}`)
    return dir
  }

  async #git(repo, ...args) {
    const result = await exec(['git', '-C', await this.open(repo), ...args])
    if (!result.ok) throw new Error(tail(result, 1))
    return result.stdout
  }

  async head(repo) {
    return (await this.#git(repo, 'rev-parse', 'HEAD')).trim()
  }

  async has(repo, sha) {
    const known = () => this.#git(repo, 'cat-file', '-e', `${sha}^{commit}`).then(() => true, () => false)
    return (await known()) || (await this.#git(repo, 'fetch', '-q', '--filter=blob:none', 'origin', sha).then(known, () => false))
  }

  /** Map of file path (relative to `path`) to git blob id at a commit. */
  async tree(repo, sha, path = '') {
    const out = await this.#git(repo, 'ls-tree', '-r', '-z', path ? `${sha}:${path}` : sha)
    return new Map(out.split('\0').filter(Boolean).map((line) => {
      const [meta, file] = line.split('\t')
      return [file, meta.split(' ')[2]]
    }))
  }

  /** Files changed between two commits, under `path` plus any licence at the root. */
  async changes(repo, from, to, path = '') {
    const out = await this.#git(repo, 'diff', '--raw', '--no-renames', '--abbrev=40', '-z', from, to)
    const parts = out.split('\0').filter(Boolean)
    const changes = []
    for (let i = 0; i < parts.length; i += 2) {
      const [, mode, , , status] = parts[i].split(' ')
      const file = parts[i + 1]
      if (!path || file.startsWith(`${path}/`) || LICENSE.test(file)) changes.push({ file, status, executable: mode === '100755' })
    }
    return changes
  }

  close() {
    rmSync(this.#dir, { recursive: true, force: true })
  }
}

const LICENSE = /^(licen[sc]e|copying)[^/]*$/i
const RUNNABLE = /\.(sh|bash|zsh|py|js|mjs|cjs|ts|rb|pl|ps1|bat|cmd)$/i
const HOOKS = /(^|\/)(hooks?\/|hooks?\.json$|[\w-]*hooks\.json$|\.mcp\.json$)/i
const TESTS = /(^|\/)(tests?|__tests__|benchmarks?|evals?|docs|examples?|\.github)\//i

/** Changes a person should look at before accepting an update. */
export function riskAlerts(changes) {
  const alerts = []
  const report = (label, files) => {
    if (files.length) alerts.push(`${label}: ${files.slice(0, 3).map((c) => c.file).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}`)
  }
  report('license file changed', changes.filter((c) => LICENSE.test(c.file.split('/').at(-1))))
  const code = changes.filter((c) => c.status !== 'D' && !TESTS.test(c.file) && (c.executable || RUNNABLE.test(c.file) || HOOKS.test(c.file)))
  report('new script or hook', code.filter((c) => c.status === 'A'))
  report('changed script or hook', code.filter((c) => c.status !== 'A'))
  return alerts
}

const IGNORED = new Set(['.git', '.DS_Store', '__pycache__', '.in_use'])

/** Same shape as Upstream.tree, computed from files on disk. */
export function localTree(dir, prefix = '') {
  const files = new Map()
  for (const name of readdirSync(join(dir, prefix))) {
    if (IGNORED.has(name)) continue
    const rel = prefix ? `${prefix}/${name}` : name
    const stat = lstatSync(join(dir, rel))
    if (stat.isDirectory()) for (const entry of localTree(dir, rel)) files.set(...entry)
    else {
      const data = stat.isSymbolicLink() ? Buffer.from(readlinkSync(join(dir, rel))) : readFileSync(join(dir, rel))
      files.set(rel, createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex'))
    }
  }
  return files
}

export const sameTree = (a, b) => a.size === b.size && [...a].every(([file, id]) => b.get(file) === id)

/** For agents that add their own files: every upstream skill file must be there, unchanged. */
export function containsSkills(dir, tree) {
  if (!existsSync(dir)) return false
  const local = localTree(dir)
  const skills = [...tree].filter(([file]) => file.startsWith('skills/'))
  return skills.length > 0 && [...tree].every(([file, id]) => (file.startsWith('skills/') ? local.get(file) === id : !local.has(file) || local.get(file) === id))
}

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`)
  return res.json()
}

export const marketplaceManifest = (repo) => getJson(`https://raw.githubusercontent.com/${repo}/HEAD/.claude-plugin/marketplace.json`)

/** Archived repositories no longer get fixes. Anonymous GitHub API calls may be rate limited. */
export async function archivedAlert(repo) {
  const token = process.env.GITHUB_TOKEN
  try {
    const info = await getJson(`https://api.github.com/repos/${repo}`, token ? { authorization: `Bearer ${token}` } : {})
    return info.archived ? 'the repository was archived' : null
  } catch (e) {
    return `could not check whether the repository is archived (${e.message})`
  }
}

/** Latest published version and what changed in the package metadata. */
export async function packageUpdate({ registry, name }, current) {
  if (registry === 'pypi') {
    const { info } = await getJson(`https://pypi.org/pypi/${name}/json`)
    return { latest: info.version, alerts: majorAlert(current, info.version) }
  }
  const base = `https://registry.npmjs.org/${name.replace('/', '%2f')}`
  const latest = await getJson(`${base}/latest`)
  const alerts = majorAlert(current, latest.version)
  if (current && current !== latest.version) {
    const old = await getJson(`${base}/${current}`).catch(() => null)
    const hooks = (pkg) => ['preinstall', 'install', 'postinstall'].filter((s) => pkg.scripts?.[s])
    if (!old) alerts.push(`could not compare with version ${current}`)
    else {
      if (old.license !== latest.license) alerts.push(`license changed: ${old.license} to ${latest.license}`)
      const added = hooks(latest).filter((s) => old.scripts?.[s] !== latest.scripts[s])
      if (added.length) alerts.push(`new or changed install script: ${added.join(', ')}`)
    }
  }
  return { latest: latest.version, alerts }
}

const majorAlert = (from, to) => (from && from.split('.')[0] !== to.split('.')[0] ? [`major version change: ${from} to ${to}`] : [])
