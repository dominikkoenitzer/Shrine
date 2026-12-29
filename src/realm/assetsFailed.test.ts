import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => vi.unstubAllGlobals())

function line(fails: (url: string) => boolean) {
  const asked: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url)
    return { ok: !fails(url), status: 503, blob: async () => new Blob([url]) }
  })
  vi.stubGlobal(
    'Image',
    class {
      src = ''
      async decode() {}
    },
  )
  return asked
}

describe('a picture that failed to download', () => {
  it.each(['high', 'phone'] as const)('is asked for again by a scene built anew on %s', async (tier) => {
    let down = true
    const asked = line((url) => down && url.includes('sakura_bark/diff_1k'))
    vi.resetModules()
    const { loadPbr, prefetchSets } = await import('./assets')
    prefetchSets(tier)
    await expect(loadPbr('sakura_bark', tier)).rejects.toThrow('503')
    // the GPU was lost and the page builds the scene again, on a line that works now
    down = false
    prefetchSets(tier)
    const again = await loadPbr('sakura_bark', tier)
    expect(again.map).toBeDefined()
    expect(asked.filter((url) => url.endsWith('sakura_bark/diff_1k.webp'))).toHaveLength(2)
  })

  it('is not asked for again by the same scene', async () => {
    const asked = line((url) => url.includes('sakura_bark/diff_1k'))
    vi.resetModules()
    const { loadPbr, prefetchSets } = await import('./assets')
    prefetchSets('high')
    await expect(loadPbr('sakura_bark', 'high')).rejects.toThrow('503')
    await expect(loadPbr('sakura_bark', 'high')).rejects.toThrow('503')
    expect(asked.filter((url) => url.endsWith('sakura_bark/diff_1k.webp'))).toHaveLength(1)
  })

  it('leaves what loaded for the first scene to the scene built anew', async () => {
    const asked = line((url) => url.includes('sakura_bark/diff_1k'))
    vi.resetModules()
    const { loadPbr, prefetchSets } = await import('./assets')
    prefetchSets('high')
    const first = await loadPbr('stone', 'high')
    await expect(loadPbr('sakura_bark', 'high')).rejects.toThrow('503')
    const count = asked.length
    prefetchSets('high')
    const again = await loadPbr('stone', 'high')
    expect(again.map).toBe(first.map)
    // only the file that failed is asked for again
    expect(asked.slice(count)).toEqual(['/realm/tex/sakura_bark/diff_1k.webp'])
  })

  it('leaves the 2k step of the old scene running when the scene built anew dropped it', async () => {
    line((url) => url.includes('stone/diff_1k'))
    vi.resetModules()
    const { loadPbr, prefetchSets, upgradeTextures } = await import('./assets')
    await loadPbr('gravel', 'ultra')
    await expect(loadPbr('stone', 'ultra')).rejects.toThrow('503')
    // the old scene's frames stop after its first swap: its GPU is gone
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    const old = upgradeTextures('ultra', () => held)
    await new Promise((resolve) => setTimeout(resolve, 10))
    prefetchSets('ultra')
    release()
    await expect(old).resolves.toBeUndefined()
  })
})
