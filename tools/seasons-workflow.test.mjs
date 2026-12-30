import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { cleanUp, commit, git, remoteAndClone, scratch, write } from './git-fixture.mjs'
import { issueFor, syncSeasons } from './season-sync.mjs'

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

// runs the issue step on what the sync wrote for these results, with the listed titles already open
function runIssueStep(results, open) {
  const dir = scratch()
  write(dir, 'temp/issues/.keep', '')
  for (const result of results) {
    const issue = issueFor(result)
    if (issue) write(dir, `temp/issues/${result.branch}.md`, `${issue.title}\n${issue.body}\n`)
  }
  write(dir, 'open', open.map((title) => `${title}\n`).join(''))
  write(dir, 'step.sh', stepScript('Open an issue for each season left behind'))
  write(dir, 'bin/gh', `#!/bin/sh\nif [ "$1 $2" = "issue list" ]; then cat "${dir}/open"; exit 0; fi\nif [ "$1 $2" = "issue create" ]; then echo "$4" >> "${dir}/created"; fi\n`, 0o755)
  const run = spawnSync('bash', ['--noprofile', '--norc', '-e', path.join(dir, 'step.sh')], {
    encoding: 'utf8',
    env: { ...process.env, RUNNER_TEMP: path.join(dir, 'temp'), PATH: `${path.join(dir, 'bin')}${path.delimiter}${process.env.PATH}` },
  })
  const created = fs.existsSync(path.join(dir, 'created')) ? fs.readFileSync(path.join(dir, 'created'), 'utf8').trim().split('\n') : []
  return { status: run.status, created }
}

// a real sync of halloween after a fix on main, with a hook in the clone or the remote
function syncWith(hook) {
  const { remote, clone } = remoteAndClone()
  git(clone, 'checkout', '--quiet', '-b', 'halloween')
  commit(clone, { 'src/realm/seasons/halloween/index.ts': 'dress, worked on\n' }, 'dress')
  git(clone, 'push', '--quiet', 'origin', 'halloween')
  git(clone, 'checkout', '--quiet', 'main')
  commit(clone, { 'src/realm/pond.ts': 'pond, fixed\n' }, 'fix')
  git(clone, 'push', '--quiet', 'origin', 'main')
  hook({ remote, clone })
  return syncSeasons({ cwd: clone, branches: ['halloween'] })[0]
}

// someone pushes to the season while the sync merges
const syncedRace = () =>
  syncWith(({ remote, clone }) => {
    const theirs = scratch()
    git(theirs, 'clone', '--quiet', remote, '.')
    git(theirs, 'checkout', '--quiet', 'halloween')
    commit(theirs, { 'src/realm/seasons/halloween/late.ts': 'late\n' }, 'late')
    write(clone, '.git/hooks/post-merge', `#!/bin/sh\nunset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE\ngit -C "${theirs.replace(/\\/g, '/')}" push --quiet origin halloween\n`, 0o755)
  })

// the remote turns the push down, as it does for a change to a workflow file
const syncedRefusal = () =>
  syncWith(({ remote }) => {
    write(remote, 'hooks/pre-receive', '#!/bin/sh\necho turned down >&2\nexit 1\n', 0o755)
  })

describe('the step that opens an issue for each season left behind', { timeout: 30_000 }, () => {
  const conflict = { branch: 'halloween', status: 'conflict', files: ['src/realm/pond.ts'] }

  it('opens one for a conflict, once', () => {
    const first = runIssueStep([conflict], [])
    expect(first).toEqual({ status: 0, created: [issueFor(conflict).title] })
    expect(runIssueStep([conflict], first.created)).toEqual({ status: 0, created: [] })
  })

  it('opens none for a push that lost the race', () => {
    const raced = syncedRace()
    expect(runIssueStep([raced], [])).toEqual({ status: 0, created: [] })
  })

  it('still opens a conflict while an issue for a turned-down push is open', () => {
    const refused = syncedRefusal()
    const before = runIssueStep([refused], [])
    expect(before.created).toHaveLength(1)
    expect(runIssueStep([conflict], before.created)).toEqual({ status: 0, created: [issueFor(conflict).title] })
  })
})
