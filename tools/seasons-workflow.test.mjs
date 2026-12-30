import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { cleanUp, scratch, write } from './git-fixture.mjs'

afterEach(cleanUp)

const workflow = fs.readFileSync(new URL('../.github/workflows/seasons.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// the run block of a step, as the runner hands it to the shell
function stepScript(name) {
  const found = workflow.match(new RegExp(`\\n( *)- name: ${name}\\n(?:\\1 {2}.*\\n)*?\\1 {2}run: \\|\\n((?:(?:\\1 {4}.*)?\\n)+)`))
  if (!found) throw new Error(`no run block for ${name}`)
  return found[2].replace(new RegExp(`^${found[1]} {4}`, 'gm'), '')
}

const hasJq = spawnSync('jq', ['--version']).status === 0

// runs the step under bash -e, as Actions does without a shell key, with a gh that fails on the listed calls
function runStep(name, results, failOn) {
  const dir = scratch()
  write(dir, 'temp/seasons.json', JSON.stringify(results))
  write(dir, 'step.sh', stepScript(name))
  write(dir, 'bin/gh', `#!/bin/sh\necho "$*" >> "${dir}/calls"\ncase " $* " in\n${failOn.map((branch) => `  *" --ref ${branch} "*) echo "HTTP 502" >&2; exit 1 ;;\n`).join('')}esac\n`, 0o755)
  const run = spawnSync('bash', ['--noprofile', '--norc', '-e', path.join(dir, 'step.sh')], {
    encoding: 'utf8',
    env: { ...process.env, RUNNER_TEMP: path.join(dir, 'temp'), PATH: `${path.join(dir, 'bin')}${path.delimiter}${process.env.PATH}` },
  })
  const calls = fs.existsSync(path.join(dir, 'calls')) ? fs.readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n') : []
  return { status: run.status, calls }
}

const results = [
  { branch: 'halloween', status: 'merged', commit: 'a' },
  { branch: 'christmas', status: 'conflict', files: ['src/realm/pond.ts'] },
  { branch: 'spring', status: 'merged', commit: 'b' },
  { branch: 'summer', status: 'current' },
  { branch: 'autumn', status: 'merged', commit: 'c' },
]

describe.skipIf(!hasJq)('the step that starts CI on the merged seasons', () => {
  it('starts CI once on each merged season', () => {
    const { status, calls } = runStep('Check the merged seasons', results, [])
    expect(calls).toEqual(['workflow run ci.yml --ref halloween', 'workflow run ci.yml --ref spring', 'workflow run ci.yml --ref autumn'])
    expect(status).toBe(0)
  })

  it('still starts the others when one start fails, and fails the step', () => {
    for (const failed of ['halloween', 'spring', 'autumn']) {
      const { status, calls } = runStep('Check the merged seasons', results, [failed])
      expect(calls, failed).toEqual(['workflow run ci.yml --ref halloween', 'workflow run ci.yml --ref spring', 'workflow run ci.yml --ref autumn'])
      expect(status, failed).not.toBe(0)
    }
  })

  it('fails the step when every start fails', () => {
    const { status, calls } = runStep('Check the merged seasons', results, ['halloween', 'spring', 'autumn'])
    expect(calls).toHaveLength(3)
    expect(status).not.toBe(0)
  })
})
