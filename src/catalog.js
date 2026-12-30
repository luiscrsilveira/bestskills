import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

export const catalog = JSON.parse(readFileSync(new URL('./catalog.json', import.meta.url), 'utf8'))
export const items = [...catalog.methods, ...catalog.resources]

export const skillName = (item) => basename(item.path)
export const skillUrl = (item, sha = item.sha) => `https://github.com/${item.repo}/tree/${sha}/${item.path}`

/** How an item reaches an agent: its explicit entry, its setup routine, or a plain skill. */
export function support(item, agent) {
  if (item.install) return item.install[agent]
  return { type: item.setup ? 'setup' : 'skill' }
}
