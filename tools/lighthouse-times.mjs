// Prints the median times of the Lighthouse runs, the measured ones and the calculated ones beside them.
// usage: node tools/lighthouse-times.mjs <folder with measured/ and calculated/>
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.argv[2] ?? '.lighthouseci'
const AUDITS = { 'first text': 'first-contentful-paint', 'largest text or picture': 'largest-contentful-paint' }
const median = (list) => list.sort((a, b) => a - b)[Math.floor(list.length / 2)]

let printed = 0
for (const kind of ['measured', 'calculated']) {
  const manifest = join(root, kind, 'manifest.json')
  if (!existsSync(manifest)) continue
  const runs = JSON.parse(readFileSync(manifest, 'utf8')).map((run) => JSON.parse(readFileSync(run.jsonPath, 'utf8')))
  const times = Object.entries(AUDITS).map(([label, id]) => `${label} ${Math.round(median(runs.map((run) => run.audits[id].numericValue)))} ms`)
  console.log(`${kind}, median of ${runs.length}: ${times.join(', ')}`)
  printed++
}
if (!printed) {
  console.error(`no Lighthouse reports in ${root}`)
  process.exit(1)
}
