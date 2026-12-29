import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A stand-in for the browser and the WebGL renderer, so the realm runs in node.
const fake = vi.hoisted(() => {
  const listeners = () => {
    const on = new Map<string, Set<(e: Event) => void>>()
    return {
      addEventListener: (type: string, fn: (e: Event) => void) => {
        if (!on.has(type)) on.set(type, new Set())
        on.get(type)!.add(fn)
      },
      removeEventListener: (type: string, fn: (e: Event) => void) => void on.get(type)?.delete(fn),
      dispatch: (type: string) => {
        for (const fn of on.get(type) ?? []) fn({ type, preventDefault: () => {} } as Event)
      },
    }
  }
  const state = { renderers: [] as FakeRenderer[] }
  class FakeRenderer {
    debug = { checkShaderErrors: false }
    shadowMap = { enabled: false, type: 0, autoUpdate: true, needsUpdate: false }
    capabilities = { getMaxAnisotropy: () => 16 }
    domElement = Object.assign(listeners(), { style: {} as Record<string, string>, remove: vi.fn() })
    dispose = vi.fn()
    forceContextLoss = vi.fn()
    setPixelRatio = vi.fn()
    setSize = vi.fn()
    constructor() {
      state.renderers.push(this)
    }
    getContext() {
      return { getExtension: () => null }
    }
  }
  return { listeners, state, FakeRenderer }
})

vi.mock('three', async (importOriginal) => ({ ...(await importOriginal<typeof import('three')>()), WebGLRenderer: fake.FakeRenderer }))

beforeEach(() => {
  fake.state.renderers.length = 0
  vi.stubGlobal('location', { search: '' })
  vi.stubGlobal('history', { state: null })
  vi.stubGlobal('window', Object.assign(fake.listeners(), { matchMedia: () => ({ matches: false }), innerWidth: 800, innerHeight: 600, devicePixelRatio: 1, setTimeout, clearTimeout }))
  vi.stubGlobal('document', Object.assign(fake.listeners(), { hidden: false, documentElement: { dataset: { season: 'none' } } }))
  vi.stubGlobal('screen', { width: 1920, height: 1080 })
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  vi.stubGlobal('IntersectionObserver', class {
    observe() {}
    disconnect() {}
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const container = () => ({ appendChild: vi.fn(), clientWidth: 800, clientHeight: 600 }) as unknown as HTMLElement

describe('a still screen on a computer whose GPU is too slow for the full rate', () => {
  it('does not step the resolution up while nothing moves', async () => {
    const { Realm } = await import('./realm')
    const { MIN_SCALE, initialScaleState } = await import('./quality')
    const realm = new Realm(container(), { tier: 'high', reducedMotion: false })
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    // the GPU takes 22 ms a frame at the lowest scale: over the 16.7 ms of the full rate, inside the 33 ms of the calm one
    const frameTimer = { available: true, collect: (into: number[]) => void into.push(22), begin() {}, end() {}, dispose() {} }
    Object.assign(realm, { ready: true, readyAt: 0, windowStart: 0, quality: initialScaleState(MIN_SCALE), dprScale: MIN_SCALE, frameTimer, calm: true, interval: 1000 / 30 })
    const sample = (realm as unknown as { sampleFrame(raw: number): void }).sampleFrame.bind(realm)
    for (let frame = 0; frame < 30 * 40; frame++) {
      now += 1000 / 30
      sample(1 / 30)
    }
    expect(realm.qualityInfo.scale).toBeCloseTo(MIN_SCALE)
  })
})
