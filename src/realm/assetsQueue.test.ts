import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

// what a promise came to by now: 'done', 'failed' or 'waiting'
function settled(p: Promise<unknown>): () => string {
  let state = 'waiting'
  p.then(
    () => (state = 'done'),
    () => (state = 'failed'),
  )
  return () => state
}

describe('the download queue on a line where some files never answer', () => {
  it('still lets the sky of a scene built again through when the barks never answer', async () => {
    vi.useFakeTimers()
    const asked: string[] = []
    vi.stubGlobal('fetch', (url: string) => {
      asked.push(url)
      // the barks only the trees need: they keep their plain colour without them
      if (/_bark\//.test(url)) return new Promise(() => {})
      return Promise.resolve({ ok: true, blob: async () => new Blob([url]) })
    })
    vi.stubGlobal(
      'Image',
      class {
        src = ''
        async decode() {}
      },
    )
    vi.resetModules()
    const { SKY_RANK, bitmap, loadPbr, prefetchSets } = await import('./assets')
    prefetchSets('high')
    // the first garden opens with everything but the barks
    const stone = settled(loadPbr('stone', 'high'))
    await vi.advanceTimersByTimeAsync(100)
    expect(stone()).toBe('done')
    // the GPU was lost and the scene is built again: its sky is first in line
    const sky = settled(bitmap('/realm/sky/evening_road_01_puresky/bg_8k.webp', 'auto', SKY_RANK))
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
    expect(asked).toContain('/realm/sky/evening_road_01_puresky/bg_8k.webp')
    expect(sky()).toBe('done')
  })

  it('still runs at most four downloads at once while they answer', async () => {
    vi.useFakeTimers()
    let running = 0
    let most = 0
    vi.stubGlobal('fetch', async (url: string) => {
      running++
      most = Math.max(most, running)
      await new Promise((resolve) => setTimeout(resolve, 1000))
      running--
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
    const { bitmap } = await import('./assets')
    const all = Promise.all(Array.from({ length: 12 }, (_, i) => bitmap(`/realm/tex/soil/diff_${i}.webp`, 'low', 1)))
    await vi.advanceTimersByTimeAsync(10000)
    await all
    expect(most).toBe(4)
  })

  it('hands on each lane once when a download that held it past the limit ends after all', async () => {
    vi.useFakeTimers()
    const late: (() => void)[] = []
    let running = 0
    let most = 0
    vi.stubGlobal('fetch', (url: string) => {
      running++
      most = Math.max(most, running)
      const answer = () => {
        running--
        return { ok: true, blob: async () => new Blob([url]) }
      }
      if (url.includes('late')) return new Promise((resolve) => late.push(() => resolve(answer())))
      return new Promise((resolve) => setTimeout(() => resolve(answer()), 10))
    })
    vi.stubGlobal(
      'Image',
      class {
        src = ''
        async decode() {}
      },
    )
    vi.resetModules()
    const { bitmap } = await import('./assets')
    const slow = Array.from({ length: 4 }, (_, i) => bitmap(`/realm/tex/late/diff_${i}.webp`, 'low', 1))
    const quick = Promise.all(Array.from({ length: 4 }, (_, i) => bitmap(`/realm/tex/soil/diff_${i}.webp`, 'low', 2)))
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
    await quick
    // the late ones answer at last; their lanes must not be handed on a second time
    for (const go of late) go()
    await Promise.all(slow)
    running = 0
    most = 0
    const after = Promise.all(Array.from({ length: 12 }, (_, i) => bitmap(`/realm/tex/rock/diff_${i}.webp`, 'low', 3)))
    await vi.advanceTimersByTimeAsync(1000)
    await after
    expect(most).toBe(4)
  })

  it('still runs four at once on a slow line where every file answers but takes longer than the limit', async () => {
    vi.useFakeTimers()
    let running = 0
    let most = 0
    vi.stubGlobal('fetch', async (url: string) => {
      running++
      most = Math.max(most, running)
      return {
        ok: true,
        blob: async () => {
          await new Promise((resolve) => setTimeout(resolve, 60000))
          running--
          return new Blob([url])
        },
      }
    })
    vi.stubGlobal(
      'Image',
      class {
        src = ''
        async decode() {}
      },
    )
    vi.resetModules()
    const { bitmap } = await import('./assets')
    const all = Promise.all(Array.from({ length: 12 }, (_, i) => bitmap(`/realm/tex/soil/diff_${i}.webp`, 'low', 1)))
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
    await all
    expect(most).toBe(4)
  })

  it('keeps the lane of a loader job that has begun to answer, however long it takes', async () => {
    vi.useFakeTimers()
    vi.resetModules()
    const { inTurn } = await import('./assets')
    let running = 0
    let most = 0
    const job = async (answered?: () => void) => {
      running++
      most = Math.max(most, running)
      answered?.()
      await new Promise((resolve) => setTimeout(resolve, 60000))
      running--
    }
    const all = Promise.all(Array.from({ length: 8 }, () => inTurn(1, job)))
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
    await all
    expect(most).toBe(4)
  })
})
