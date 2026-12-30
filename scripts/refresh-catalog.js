#!/usr/bin/env node
// For maintainers: revisits every source in the catalog and shows what changed since the last review.
// With --write, moves the pins to the latest versions. Read the listed changes before publishing.
import { writeFileSync } from 'node:fs'
import { catalog, items } from '../src/catalog.js'
import { archivedAlert, packageUpdate, riskAlerts, Upstream } from '../src/upstream.js'

const upstream = new Upstream()
let failed = false
try {
  const reports = await Promise.all(items.map(async (item) => {
    const lines = []
    const apply = []
    try {
      const archived = await archivedAlert(item.repo)
      if (archived) lines.push(`! ${archived}`)
      if (item.sha) {
        const head = await upstream.head(item.repo)
        const changes = await upstream.changes(item.repo, item.sha, head, item.path ?? item.file)
        const own = item.file ? changes.filter((c) => c.file === item.file) : changes
        if (own.length) {
          lines.push(`https://github.com/${item.repo}/compare/${item.sha}...${head}`, ...own.map((c) => `${c.status} ${c.file}`), ...riskAlerts(own).map((a) => `! ${a}`))
          apply.push(() => (item.sha = head))
        }
      }
      if (item.package) {
        const { latest, alerts } = await packageUpdate(item.package, item.package.version)
        if (latest !== item.package.version) {
          lines.push(`${item.package.name} ${item.package.version} -> ${latest}`, ...alerts.map((a) => `! ${a}`))
          apply.push(() => (item.package.version = latest))
        }
      }
    } catch (e) {
      failed = true
      lines.push(`! ${e.message}`)
    }
    return { item, lines, apply }
  }))
  for (const { item, lines } of reports) console.log(`${item.name}: ${lines.length ? `\n  ${lines.join('\n  ')}` : 'no changes'}`)
  if (process.argv.includes('--write')) {
    reports.flatMap((r) => r.apply).forEach((change) => change())
    catalog.reviewed = new Date().toISOString().slice(0, 10)
    writeFileSync(new URL('../src/catalog.json', import.meta.url), `${JSON.stringify(catalog, null, 2)}\n`)
    console.log('\nsrc/catalog.json updated. Review the changes above, run the tests and try an install before publishing.')
  }
} finally {
  upstream.close()
}
process.exitCode = failed ? 1 : 0
