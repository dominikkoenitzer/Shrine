import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'

import { cleanUp, commit, git, remoteAndClone, scratch, write } from './git-fixture.mjs'
import { issueFor, syncSeasons } from './season-sync.mjs'

afterEach(cleanUp)

const tip = (repo, ref) => git(repo, 'rev-parse', ref).trim()
const parents = (repo, ref) => git(repo, 'rev-list', '--parents', '-n', '1', ref).trim().split(' ').slice(1)

// a remote with main and the halloween and christmas branches, and a clean
// clone of it standing on main, as CI has it
function setUp() {
  const { remote, clone } = remoteAndClone()
  git(clone, 'checkout', '--quiet', '-b', 'halloween')
  commit(clone, { 'src/realm/seasons/halloween/index.ts': 'dress, worked on\n' }, 'dress')
  git(clone, 'push', '--quiet', 'origin', 'halloween')
  git(clone, 'checkout', '--quiet', '-b', 'christmas', 'main')
  commit(clone, { 'src/realm/seasons/christmas/index.ts': 'snow\n' }, 'snow')
  git(clone, 'push', '--quiet', 'origin', 'christmas')
  git(clone, 'checkout', '--quiet', 'main')
  return { remote, clone }
}

// someone else's checkout of the same remote
function other(remote) {
  const dir = scratch()
  git(dir, 'clone', '--quiet', remote, '.')
  return dir
}

const guide = fs.readFileSync(new URL('../docs/seasons.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// the sentence of the guide's bullet that starts with lead and holds the words
function guideSentence(lead, words) {
  const bullet = guide.split('\n').find((line) => line.startsWith(`- ${lead}`)) ?? ''
  return bullet.split(/(?<=\.)\s+/).find((sentence) => sentence.includes(words)) ?? ''
}

// the git commands a text gives, in order, run where a person would run them
function follow(cwd, text) {
  const steps = [...text.matchAll(/`git ([^`]+)`/g)].map((m) => m[1].replace(/<name>/g, 'halloween').split(' '))
  expect(steps.length, text).toBeGreaterThan(0)
  for (const step of steps) spawnSync('git', step, { cwd, encoding: 'utf8', env: { ...process.env, GIT_MERGE_AUTOEDIT: 'no' } })
}

// what a person does after the written steps: commit a merge left open, push
function finish(cwd, branch) {
  if (spawnSync('git', ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD'], { cwd }).status === 0) git(cwd, 'commit', '--quiet', '--no-edit')
  git(cwd, 'push', '--quiet', 'origin', branch)
}

// each test builds real repositories; git starts slowly on some systems
describe('syncSeasons', { timeout: 30_000 }, () => {
  it('merges a fix on main into every season and pushes it', () => {
    const { remote, clone } = setUp()
    const fix = commit(clone, { 'src/realm/pond.ts': 'pond, fixed\n' }, 'fix')
    git(clone, 'push', '--quiet', 'origin', 'main')
    const before = tip(remote, 'halloween')
    const results = syncSeasons({ cwd: clone, branches: ['halloween', 'christmas'] })
    expect(results.map((r) => r.status)).toEqual(['merged', 'merged'])
    for (const branch of ['halloween', 'christmas']) {
      expect(tip(remote, branch)).toBe(results.find((r) => r.branch === branch).commit)
      expect(parents(remote, branch)[1]).toBe(fix)
      expect(git(remote, 'log', '-1', '--format=%s', branch).trim()).toBe(`merge main into ${branch}`)
      expect(git(remote, 'show', `${branch}:src/realm/pond.ts`)).toBe('pond, fixed\n')
    }
    expect(parents(remote, 'halloween')[0]).toBe(before)
    // the checkout is left as it was found
    expect(git(clone, 'symbolic-ref', '--short', 'HEAD').trim()).toBe('main')
    expect(git(clone, 'status', '--porcelain')).toBe('')
  })

  it('leaves a season that already has main alone', () => {
    const { remote, clone } = setUp()
    const before = tip(remote, 'halloween')
    expect(syncSeasons({ cwd: clone, branches: ['halloween'] })).toEqual([{ branch: 'halloween', status: 'current' }])
    expect(tip(remote, 'halloween')).toBe(before)
  })

  it('skips a season branch that does not exist yet', () => {
    const { clone } = setUp()
    expect(syncSeasons({ cwd: clone, branches: ['spring'] })).toEqual([{ branch: 'spring', status: 'missing' }])
  })

  it('aborts on a conflict, pushes nothing and names the files', () => {
    const { remote, clone } = setUp()
    const theirs = other(remote)
    git(theirs, 'checkout', '--quiet', 'halloween')
    commit(theirs, { 'src/realm/pond.ts': 'pond, the season way\n' }, 'reach out')
    git(theirs, 'push', '--quiet', 'origin', 'halloween')
    commit(clone, { 'src/realm/pond.ts': 'pond, the main way\n', 'src/realm/season.ts': 'shared, fine\n' }, 'fix')
    git(clone, 'push', '--quiet', 'origin', 'main')
    const before = { halloween: tip(remote, 'halloween'), christmas: tip(remote, 'christmas') }
    const results = syncSeasons({ cwd: clone, branches: ['halloween', 'christmas'] })
    expect(results[0]).toEqual({ branch: 'halloween', status: 'conflict', files: ['src/realm/pond.ts'] })
    expect(tip(remote, 'halloween')).toBe(before.halloween)
    // the next season still gets main
    expect(results[1].status).toBe('merged')
    expect(tip(remote, 'christmas')).not.toBe(before.christmas)
    expect(git(clone, 'symbolic-ref', '--short', 'HEAD').trim()).toBe('main')
    expect(git(clone, 'status', '--porcelain')).toBe('')
    expect(() => git(clone, 'rev-parse', '--verify', '--quiet', 'MERGE_HEAD')).toThrow()
  })

  it('never overwrites a push that came in after the fetch', () => {
    const { remote, clone } = setUp()
    commit(clone, { 'src/realm/pond.ts': 'pond, fixed\n' }, 'fix')
    git(clone, 'push', '--quiet', 'origin', 'main')
    const theirs = other(remote)
    git(theirs, 'checkout', '--quiet', 'halloween')
    const raced = commit(theirs, { 'src/realm/seasons/halloween/late.ts': 'late\n' }, 'late')
    // someone pushes to the season while the sync is merging: a pre-push hook
    // in the sync's checkout stands in for that moment (outside Windows, git
    // skips a hook that is not executable)
    const to = theirs.replace(/\\/g, '/')
    write(clone, '.git/hooks/pre-push', `#!/bin/sh\nunset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE\ngit -C "${to}" push --quiet origin halloween\n`, 0o755)
    const results = syncSeasons({ cwd: clone, branches: ['halloween'] })
    expect(results[0].status).toBe('failed')
    expect(tip(remote, 'halloween')).toBe(raced)
  })

  it('never overwrites a push that came in after the fetch, before the push began', () => {
    const { remote, clone } = setUp()
    commit(clone, { 'src/realm/pond.ts': 'pond, fixed\n' }, 'fix')
    git(clone, 'push', '--quiet', 'origin', 'main')
    const theirs = other(remote)
    git(theirs, 'checkout', '--quiet', 'halloween')
    const raced = commit(theirs, { 'src/realm/seasons/halloween/late.ts': 'late\n' }, 'late')
    // the push lands while the sync merges, so the remote already shows it when the sync's push starts
    const to = theirs.replace(/\\/g, '/')
    write(clone, '.git/hooks/post-merge', `#!/bin/sh\nunset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE\ngit -C "${to}" push --quiet origin halloween\n`, 0o755)
    const results = syncSeasons({ cwd: clone, branches: ['halloween'] })
    expect(results[0].status).toBe('failed')
    expect(tip(remote, 'halloween')).toBe(raced)
  })

  it('opens no issue for a push that lost the race, in either order', () => {
    for (const hook of ['pre-push', 'post-merge']) {
      const { remote, clone } = setUp()
      commit(clone, { 'src/realm/pond.ts': 'pond, fixed\n' }, 'fix')
      git(clone, 'push', '--quiet', 'origin', 'main')
      const theirs = other(remote)
      git(theirs, 'checkout', '--quiet', 'halloween')
      const raced = commit(theirs, { 'src/realm/seasons/halloween/late.ts': 'late\n' }, 'late')
      const to = theirs.replace(/\\/g, '/')
      write(clone, `.git/hooks/${hook}`, `#!/bin/sh\nunset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE\ngit -C "${to}" push --quiet origin halloween\n`, 0o755)
      const [result] = syncSeasons({ cwd: clone, branches: ['halloween'] })
      expect(result.status, hook).toBe('failed')
      expect(issueFor(result), hook).toBeNull()
      expect(tip(remote, 'halloween'), hook).toBe(raced)
    }
  })

  it('gives a push the remote turns down its own issue, apart from a conflict', () => {
    const { remote, clone } = setUp()
    commit(clone, { 'src/realm/pond.ts': 'pond, fixed\n' }, 'fix')
    git(clone, 'push', '--quiet', 'origin', 'main')
    const before = tip(remote, 'halloween')
    write(remote, 'hooks/pre-receive', '#!/bin/sh\necho turned down by the remote >&2\nexit 1\n', 0o755)
    const [result] = syncSeasons({ cwd: clone, branches: ['halloween'] })
    expect(result.status).toBe('failed')
    expect(tip(remote, 'halloween')).toBe(before)
    const issue = issueFor(result)
    expect(issue).not.toBeNull()
    expect(issue.title).not.toBe(issueFor({ branch: 'halloween', status: 'conflict', files: ['src/realm/pond.ts'] }).title)
    expect(issue.title).toContain('halloween')
  })

  it('reports a merge that fails without a conflict as failed, with the reason', () => {
    const { remote, clone } = setUp()
    commit(clone, { 'src/realm/pond.ts': 'pond, fixed\n' }, 'fix')
    git(clone, 'push', '--quiet', 'origin', 'main')
    const before = tip(remote, 'halloween')
    write(clone, '.git/hooks/pre-merge-commit', '#!/bin/sh\necho stopped by a hook >&2\nexit 1\n', 0o755)
    const [result] = syncSeasons({ cwd: clone, branches: ['halloween'] })
    expect(result.status).toBe('failed')
    expect(result.reason).toMatch(/stopped by a hook/)
    expect(tip(remote, 'halloween')).toBe(before)
    expect(git(clone, 'status', '--porcelain')).toBe('')
  })

  it('never takes the season files away from its branch', () => {
    const { remote, clone } = setUp()
    // the season goes live, then is taken out again (docs/seasons.md, ways back)
    git(clone, 'merge', '--quiet', '--no-ff', '--no-edit', 'origin/halloween')
    git(clone, 'revert', '--no-edit', '-m', '1', 'HEAD')
    git(clone, 'push', '--quiet', 'origin', 'main')
    const before = tip(remote, 'halloween')
    const [result] = syncSeasons({ cwd: clone, branches: ['halloween'] })
    expect(result.status).toBe('failed')
    expect(result.reason).toContain('src/realm/seasons/halloween/index.ts')
    expect(tip(remote, 'halloween')).toBe(before)
    expect(git(remote, 'show', 'halloween:src/realm/seasons/halloween/index.ts')).toBe('dress, worked on\n')
    expect(git(clone, 'symbolic-ref', '--short', 'HEAD').trim()).toBe('main')
    expect(git(clone, 'status', '--porcelain')).toBe('')
  })

  it('keeps a fix main made inside a landed season through the next landing, following the issue and the guide', () => {
    const issueLine = (result) => issueFor(result).body.split('\n').find((line) => line.includes('still on main')) ?? ''
    for (const [name, steps] of [['issue', issueLine], ['guide', () => guideSentence('A merge that would change', 'still on')]]) {
      const { remote, clone } = setUp()
      // the season lands, then main renames a core part and updates the season to match
      git(clone, 'merge', '--quiet', '--no-ff', '--no-edit', 'origin/halloween')
      const fix = commit(clone, { 'src/realm/pond.ts': null, 'src/realm/lake.ts': 'pond\n', 'src/realm/seasons/halloween/index.ts': 'dress, worked on, for the lake\n' }, 'rename the pond')
      git(clone, 'push', '--quiet', 'origin', 'main')
      const before = tip(remote, 'halloween')
      const [result] = syncSeasons({ cwd: clone, branches: ['halloween'] })
      expect(result.status, name).toBe('failed')
      expect(tip(remote, 'halloween'), name).toBe(before)
      const worktree = other(remote)
      git(worktree, 'checkout', '--quiet', 'halloween')
      follow(worktree, steps(result))
      finish(worktree, 'halloween')
      expect(syncSeasons({ cwd: clone, branches: ['halloween'] })[0].status, name).toBe('current')
      // the next landing keeps main's fix
      git(clone, 'fetch', '--quiet', 'origin')
      git(clone, 'merge', '--quiet', '--no-ff', '--no-edit', 'origin/halloween')
      expect(git(clone, 'show', 'HEAD:src/realm/seasons/halloween/index.ts'), name).toBe('dress, worked on, for the lake\n')
      expect(git(clone, 'rev-list', 'HEAD').split('\n'), name).toContain(fix)
    }
  })

  it('keeps the work of a season taken out, following the issue and the guide', () => {
    const issueLine = (result) => issueFor(result).body.split('\n').find((line) => line.includes('taken out')) ?? ''
    for (const [name, steps] of [['issue', issueLine], ['guide', () => guideSentence('A merge that would change', 'To keep')]]) {
      const { remote, clone } = setUp()
      git(clone, 'merge', '--quiet', '--no-ff', '--no-edit', 'origin/halloween')
      git(clone, 'revert', '--no-edit', '-m', '1', 'HEAD')
      git(clone, 'push', '--quiet', 'origin', 'main')
      const [result] = syncSeasons({ cwd: clone, branches: ['halloween'] })
      expect(result.status, name).toBe('failed')
      const worktree = other(remote)
      git(worktree, 'checkout', '--quiet', 'halloween')
      follow(worktree, steps(result))
      finish(worktree, 'halloween')
      expect(git(remote, 'show', 'halloween:src/realm/seasons/halloween/index.ts'), name).toBe('dress, worked on\n')
      expect(syncSeasons({ cwd: clone, branches: ['halloween'] })[0].status, name).toBe('current')
    }
  })

  it('brings in the main on the server when the conflict steps are followed, from the issue and the guide', () => {
    for (const [name, steps] of [['issue', (result) => issueFor(result).body], ['guide', () => guideSentence('A merge that conflicts', 'worktree')]]) {
      const { remote, clone } = setUp()
      // the season's own checkout, made before main moved
      const mine = other(remote)
      git(mine, 'checkout', '--quiet', 'halloween')
      commit(mine, { 'src/realm/pond.ts': 'pond, the season way\n' }, 'reach out')
      git(mine, 'push', '--quiet', 'origin', 'halloween')
      // main moves from another checkout, as a pull request merged on the server
      const elsewhere = other(remote)
      commit(elsewhere, { 'src/realm/pond.ts': 'pond, the main way\n' }, 'fix')
      git(elsewhere, 'push', '--quiet', 'origin', 'main')
      const [result] = syncSeasons({ cwd: clone, branches: ['halloween'] })
      expect(result.status, name).toBe('conflict')
      follow(mine, steps(result))
      // settle the files, as the person would
      for (const file of git(mine, 'diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean)) {
        write(mine, file, 'pond, settled\n')
        git(mine, 'add', file)
      }
      finish(mine, 'halloween')
      expect(spawnSync('git', ['merge-base', '--is-ancestor', tip(remote, 'main'), tip(remote, 'halloween')], { cwd: remote }).status, name).toBe(0)
      expect(syncSeasons({ cwd: clone, branches: ['halloween'] })[0].status, name).toBe('current')
    }
  })

  it('keeps the work of a season taken out by following the guide in a checkout made before main moved', () => {
    const { remote, clone } = setUp()
    const mine = other(remote)
    git(mine, 'checkout', '--quiet', 'halloween')
    git(clone, 'merge', '--quiet', '--no-ff', '--no-edit', 'origin/halloween')
    git(clone, 'revert', '--no-edit', '-m', '1', 'HEAD')
    git(clone, 'push', '--quiet', 'origin', 'main')
    expect(syncSeasons({ cwd: clone, branches: ['halloween'] })[0].status).toBe('failed')
    follow(mine, guideSentence('A merge that would change', 'To keep'))
    finish(mine, 'halloween')
    expect(git(remote, 'show', 'halloween:src/realm/seasons/halloween/index.ts')).toBe('dress, worked on\n')
    expect(syncSeasons({ cwd: clone, branches: ['halloween'] })[0].status).toBe('current')
  })

  it('keeps newer season work pushed from elsewhere when an older checkout follows the steps for a season taken out', () => {
    const issueLine = (result) => issueFor(result).body.split('\n').find((line) => line.includes('taken out')) ?? ''
    for (const [name, steps] of [['issue', issueLine], ['guide', () => guideSentence('A merge that would change', 'To keep')]]) {
      const { remote, clone } = setUp()
      const mine = other(remote)
      git(mine, 'checkout', '--quiet', 'halloween')
      const elsewhere = other(remote)
      git(elsewhere, 'checkout', '--quiet', 'halloween')
      commit(elsewhere, { 'src/realm/seasons/halloween/index.ts': 'dress, newer\n' }, 'newer dress')
      git(elsewhere, 'push', '--quiet', 'origin', 'halloween')
      // the newer work lands and is taken out again
      git(clone, 'fetch', '--quiet', 'origin')
      git(clone, 'merge', '--quiet', '--no-ff', '--no-edit', 'origin/halloween')
      git(clone, 'revert', '--no-edit', '-m', '1', 'HEAD')
      git(clone, 'push', '--quiet', 'origin', 'main')
      const [result] = syncSeasons({ cwd: clone, branches: ['halloween'] })
      expect(result.status, name).toBe('failed')
      follow(mine, steps(result))
      finish(mine, 'halloween')
      expect(git(remote, 'show', 'halloween:src/realm/seasons/halloween/index.ts'), name).toBe('dress, newer\n')
      expect(syncSeasons({ cwd: clone, branches: ['halloween'] })[0].status, name).toBe('current')
    }
  })

  it('lets the conflict steps push from a checkout the sync has overtaken', () => {
    for (const [name, steps] of [['issue', (result) => issueFor(result).body], ['guide', () => guideSentence('A merge that conflicts', 'worktree')]]) {
      const { remote, clone } = setUp()
      const mine = other(remote)
      git(mine, 'checkout', '--quiet', 'halloween')
      const elsewhere = other(remote)
      git(elsewhere, 'checkout', '--quiet', 'halloween')
      commit(elsewhere, { 'src/realm/pond.ts': 'pond, the season way\n' }, 'reach out')
      git(elsewhere, 'push', '--quiet', 'origin', 'halloween')
      git(elsewhere, 'checkout', '--quiet', 'main')
      commit(elsewhere, { 'src/realm/pond.ts': 'pond, the main way\n' }, 'fix')
      git(elsewhere, 'push', '--quiet', 'origin', 'main')
      const [result] = syncSeasons({ cwd: clone, branches: ['halloween'] })
      expect(result.status, name).toBe('conflict')
      follow(mine, steps(result))
      write(mine, 'src/realm/pond.ts', 'pond, settled\n')
      git(mine, 'add', 'src/realm/pond.ts')
      finish(mine, 'halloween')
      expect(git(remote, 'show', 'halloween:src/realm/pond.ts'), name).toBe('pond, settled\n')
      expect(syncSeasons({ cwd: clone, branches: ['halloween'] })[0].status, name).toBe('current')
    }
  })

  it('pushes nothing when it cannot tell whether the season files change', () => {
    const { remote, clone } = setUp()
    commit(clone, { 'src/realm/pond.ts': 'pond, fixed\n' }, 'fix')
    git(clone, 'push', '--quiet', 'origin', 'main')
    const before = tip(remote, 'halloween')
    // git diff stops on this, git merge does not
    git(clone, 'config', 'diff.orderFile', 'not-there')
    const [result] = syncSeasons({ cwd: clone, branches: ['halloween'] })
    expect(result.status).toBe('failed')
    expect(result.reason).toContain('not-there')
    expect(tip(remote, 'halloween')).toBe(before)
    expect(git(clone, 'symbolic-ref', '--short', 'HEAD').trim()).toBe('main')
  })

  it('still merges main into a season that went live', () => {
    const { remote, clone } = setUp()
    git(clone, 'merge', '--quiet', '--no-ff', '--no-edit', 'origin/halloween')
    commit(clone, { 'src/realm/pond.ts': 'pond, fixed\n' }, 'fix')
    git(clone, 'push', '--quiet', 'origin', 'main')
    expect(syncSeasons({ cwd: clone, branches: ['halloween'] })[0].status).toBe('merged')
    expect(git(remote, 'show', 'halloween:src/realm/seasons/halloween/index.ts')).toBe('dress, worked on\n')
  })

  it('goes back to a detached start', () => {
    const { clone } = setUp()
    commit(clone, { 'src/realm/pond.ts': 'pond, fixed\n' }, 'fix')
    git(clone, 'push', '--quiet', 'origin', 'main')
    const start = tip(clone, 'HEAD')
    git(clone, 'checkout', '--quiet', '--detach')
    expect(syncSeasons({ cwd: clone, branches: ['halloween'] })[0].status).toBe('merged')
    expect(tip(clone, 'HEAD')).toBe(start)
  })

  it('refuses a checkout with changes', () => {
    const { clone } = setUp()
    write(clone, 'src/realm/pond.ts', 'pond, local\n')
    expect(() => syncSeasons({ cwd: clone, branches: ['halloween'] })).toThrow(/clean/)
  })
})

describe('issueFor', () => {
  it('writes one issue per branch that needs a person', () => {
    const issue = issueFor({ branch: 'halloween', status: 'conflict', files: ['src/realm/pond.ts'] })
    expect(issue.title).toBe('main does not merge into halloween')
    expect(issue.body).toContain('`src/realm/pond.ts`')
    expect(issueFor({ branch: 'halloween', status: 'failed', reason: 'rejected' }).body).toContain('rejected')
    for (const status of ['merged', 'current', 'missing']) expect(issueFor({ branch: 'halloween', status })).toBeNull()
  })
})
