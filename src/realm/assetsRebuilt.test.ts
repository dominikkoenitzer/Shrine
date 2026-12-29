import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => vi.unstubAllGlobals())

describe('the 2k close-up textures of a scene that is built again', () => {
  it('are taken as they are by a scene built again after the GPU dropped it', async () => {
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
    const { loadPbr, upgradeTextures } = await import('./assets')
    const first = await loadPbr('stone', 'ultra')
    await upgradeTextures('ultra', async () => {})
    const once = asked.filter((url) => url.includes('_2k')).length
    expect(once).toBeGreaterThan(0)
    // the page builds a new scene in the same module state
    const again = await loadPbr('stone', 'ultra')
    await upgradeTextures('ultra', async () => {})
    expect(again.map).toBe(first.map)
    expect(asked.filter((url) => url.includes('_2k'))).toHaveLength(once)
  })

  it('are fetched once each when the scene is built again while the first upgrade still runs', async () => {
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
    const { loadPbr, upgradeTextures } = await import('./assets')
    const first = await loadPbr('stone', 'ultra')
    // the first scene's frames stop after one swap: its GPU is gone
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    let frames = 0
    const old = upgradeTextures('ultra', async () => {
      if (frames++ >= 1) await held
    })
    await new Promise((resolve) => setTimeout(resolve, 10))
    const again = await loadPbr('stone', 'ultra')
    await upgradeTextures('ultra', async () => {})
    release()
    await old
    expect(again.map).toBe(first.map)
    expect(again.normalMap).toBe(first.normalMap)
    expect(again.arm).toBe(first.arm)
    const twoK = asked.filter((url) => url.includes('_2k'))
    expect(new Set(twoK).size).toBe(twoK.length)
  })

  it('that failed to download are asked for again by the next upgrade', async () => {
    let down = true
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      return { ok: !(down && url.includes('_2k')), status: 503, blob: async () => new Blob([url]) }
    })
    vi.stubGlobal(
      'Image',
      class {
        src = ''
        async decode() {}
      },
    )
    vi.resetModules()
    const { loadPbr, upgradeTextures } = await import('./assets')
    const { map } = await loadPbr('stone', 'ultra')
    await upgradeTextures('ultra', async () => {})
    const before = map.source.version
    down = false
    await upgradeTextures('ultra', async () => {})
    expect(map.source.version).toBeGreaterThan(before)
    expect(asked.filter((url) => url.endsWith('stone/diff_2k.webp'))).toHaveLength(2)
  })

  it('come fresh for a scene built again when the 1k image had failed', async () => {
    let down = true
    vi.stubGlobal('fetch', async (url: string) => ({ ok: !(down && url.includes('stone/diff_1k')), status: 503, blob: async () => new Blob([url]) }))
    vi.stubGlobal(
      'Image',
      class {
        src = ''
        async decode() {}
      },
    )
    vi.resetModules()
    const { loadPbr, upgradeTextures } = await import('./assets')
    await expect(loadPbr('stone', 'ultra')).rejects.toThrow('503')
    await upgradeTextures('ultra', async () => {})
    down = false
    const again = await loadPbr('stone', 'ultra')
    expect(again.map).toBeDefined()
  })
})
