import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => vi.unstubAllGlobals())

describe('the 2k close-up textures', () => {
  it('go to the GPU again, in new storage of the new size', async () => {
    vi.stubGlobal('fetch', async (url: string) => ({ ok: true, blob: async () => new Blob([url]) }))
    vi.stubGlobal(
      'Image',
      class {
        src = ''
        async decode() {}
      },
    )
    const { loadPbr, upgradeTextures } = await import('./assets')
    const { map } = await loadPbr('stone', 'ultra')
    const before = map.version
    let freed = 0
    map.addEventListener('dispose', () => freed++)
    await upgradeTextures('ultra', async () => {})
    // the renderer uploads a texture again only when its version moves
    expect(map.version).toBeGreaterThan(before)
    // the 1k storage is immutable: it must be freed for the 2k image to fit
    expect(freed).toBe(1)
  })

  it.each(['high', 'phone'] as const)('stay away on %s, download and all', async (tier) => {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      return { ok: true, blob: async () => new Blob([url]) }
    })
    vi.stubGlobal(
      'Image',
      class {
        src = ''
        async decode() {}
      },
    )
    vi.resetModules()
    const { loadPbr, texSize, upgradeTextures } = await import('./assets')
    await loadPbr('stone', tier)
    await upgradeTextures(tier, async () => {})
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.filter((url) => url.includes('_2k'))).toEqual([])
    expect(texSize(tier, 'stone')).toBe('1k')
  })
})
