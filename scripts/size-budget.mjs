// Checks the first-load size of the built app (dist/): every script, style and
// preload that index.html pulls in before the first screen draws, gzipped.
// Fails if it goes over the budget, so the app stays quick on a weak signal.
//   node scripts/size-budget.mjs [distDir]
import { readFileSync, existsSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'

export const BUDGET_KB = 160

export function initialAssets(html) {
  const out = new Set()
  for (const m of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) out.add(m[1])
  for (const m of html.matchAll(/<link\b[^>]*>/g)) {
    const tag = m[0]
    if (!/\brel="(stylesheet|modulepreload)"/.test(tag)) continue
    const href = tag.match(/\bhref="([^"]+)"/)
    if (href) out.add(href[1])
  }
  return [...out].filter((p) => !/^(https?:)?\/\//.test(p)).map((p) => p.replace(/^\.?\//, ''))
}

export function gzipKB(buf) {
  return gzipSync(buf, { level: 9 }).length / 1024
}

function main() {
  const dist = process.argv[2] || 'dist'
  const indexPath = join(dist, 'index.html')
  if (!existsSync(indexPath)) {
    console.error(`No ${indexPath}. Run "npm run build" first.`)
    process.exit(1)
  }
  const html = readFileSync(indexPath)
  let total = gzipKB(html)
  const rows = [['index.html', total]]
  for (const rel of initialAssets(html.toString())) {
    const file = resolve(dist, rel)
    const inside = relative(resolve(dist), file)
    if (!inside || inside.startsWith('..') || isAbsolute(inside)) continue
    if (!existsSync(file)) {
      console.error(`index.html points to ${rel}, which isn't in ${dist}/.`)
      process.exit(1)
    }
    const kb = gzipKB(readFileSync(file))
    rows.push([rel, kb])
    total += kb
  }
  for (const [name, kb] of rows) console.log(`${kb.toFixed(1).padStart(7)} KB  ${name}`)
  console.log(`${total.toFixed(1).padStart(7)} KB  first load, gzipped (budget ${BUDGET_KB} KB)`)
  if (total > BUDGET_KB) {
    console.error(`Over budget by ${(total - BUDGET_KB).toFixed(1)} KB.`)
    process.exit(1)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
