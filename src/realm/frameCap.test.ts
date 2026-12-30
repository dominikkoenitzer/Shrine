import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'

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
  // the time the stand-in GPU takes for a frame that is waited for, in milliseconds
  const state = { gpuMs: 0, advance: (() => {}) as (ms: number) => void }
  class FakeRenderer {
    debug = { checkShaderErrors: false }
    shadowMap = { enabled: false, type: 0, autoUpdate: true, needsUpdate: false }
    capabilities = { getMaxAnisotropy: () => 16 }
    domElement = Object.assign(listeners(), { style: {} as Record<string, string>, remove: vi.fn() })
    dispose = vi.fn()
    forceContextLoss = vi.fn()
    setPixelRatio = vi.fn()
    setSize = vi.fn()
    getContext() {
      return { getExtension: () => null, readPixels: () => state.advance(state.gpuMs) }
    }
  }
  return { listeners, state, FakeRenderer }
})

vi.mock('three', async (importOriginal) => ({ ...(await importOriginal<typeof import('three')>()), WebGLRenderer: fake.FakeRenderer }))

let now = 0
let focused = true
let frame: (() => void) | null = null

beforeEach(() => {
  now = 0
  focused = true
  frame = null
  fake.state.gpuMs = 0
  fake.state.advance = (ms) => void (now += ms)
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.stubGlobal('location', { search: '' })
  vi.stubGlobal('history', { state: null })
  vi.stubGlobal('window', Object.assign(fake.listeners(), { matchMedia: () => ({ matches: false }), innerWidth: 800, innerHeight: 600, devicePixelRatio: 1, setTimeout, clearTimeout }))
  vi.stubGlobal('document', Object.assign(fake.listeners(), { hidden: false, hasFocus: () => focused, documentElement: { dataset: { season: 'none' } } }))
  vi.stubGlobal('screen', { width: 1920, height: 1080 })
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => {
    frame = fn
    return 1
  })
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

// a ready realm whose drawing is counted; `settled` says whether the view holds still
async function readyRealm(opts: { settled?: boolean; timer?: (into: number[]) => void; onTooSlow?: () => void } = {}) {
  const { Realm } = await import('./realm')
  const { MIN_SCALE, initialScaleState } = await import('./quality')
  const realm = new Realm(container(), { tier: 'high', reducedMotion: false, ...(opts.onTooSlow && { onTooSlow: opts.onTooSlow }) })
  const render = vi.fn()
  const pose = { position: new THREE.Vector3(0, 2, 10), yaw: 0, pitch: 0, focus: 20 }
  const look = { place: null, settled: opts.settled ?? false, update: () => pose }
  const frameTimer = { available: !!opts.timer, collect: opts.timer ?? (() => {}), begin() {}, end() {}, dispose() {} }
  const pipeline = { render, timer: null, setSize() {}, dispose() {} }
  Object.assign(realm, { ready: true, readyAt: now, windowStart: now, lastInput: now, look, pipeline, frameTimer, quality: initialScaleState(MIN_SCALE), dprScale: MIN_SCALE })
  ;(realm as unknown as { tick: () => void }).tick()
  return { realm, render }
}

// screen refreshes at `hz` for `ms` milliseconds; returns the frames drawn meanwhile
function refresh(render: { mock: { calls: unknown[] } }, hz: number, ms: number): number {
  const before = render.mock.calls.length
  const end = now + ms
  let at = now
  while (at + 1000 / hz <= end + 1e-6) {
    at += 1000 / hz
    now = at
    frame!()
  }
  now = end
  return render.mock.calls.length - before
}

describe('the frame cap on a fast screen', () => {
  it('draws at most 60 frames a second on a 240 Hz screen while the view moves', async () => {
    const { realm, render } = await readyRealm({ settled: false })
    refresh(render, 240, 500)
    const drawn = refresh(render, 240, 1000)
    expect(drawn).toBeLessThanOrEqual(60)
    expect(drawn).toBeGreaterThanOrEqual(55)
    realm.dispose()
  })

  it('draws at most 30 frames a second once the view has held still for a while', async () => {
    const { realm, render } = await readyRealm({ settled: true })
    refresh(render, 240, 13000)
    const drawn = refresh(render, 240, 1000)
    expect(drawn).toBeLessThanOrEqual(30)
    expect(drawn).toBeGreaterThanOrEqual(27)
    realm.dispose()
  })

  it('draws nothing once the window has been in the background untouched for over a minute, and draws again when it comes back', async () => {
    const { realm, render } = await readyRealm({ settled: true })
    focused = false
    expect(refresh(render, 240, 30000)).toBeGreaterThan(0)
    refresh(render, 240, 31000)
    expect(refresh(render, 240, 1000)).toBe(0)
    focused = true
    expect(refresh(render, 240, 1000)).toBeGreaterThanOrEqual(27)
    expect(refresh(render, 240, 1000)).toBeLessThanOrEqual(30)
    realm.dispose()
  })
})

describe('a device too slow for the scene even at the lowest scale', () => {
  // frames of 120 ms, whose GPU time is 120 ms too: about 8 a second, well under the 14 the scene needs
  async function slowRealm(onTooSlow: () => void) {
    const { realm } = await readyRealm({ timer: (into) => void into.push(120), onTooSlow })
    const sample = (realm as unknown as { sampleFrame(raw: number): void }).sampleFrame.bind(realm)
    const frames = (ms: number) => {
      for (let t = 0; t < ms; t += 120) {
        now += 120
        sample(0.12)
      }
    }
    return { realm, frames }
  }

  it('is told so once, after its second slow window in the first half minute', async () => {
    const onTooSlow = vi.fn()
    const { realm, frames } = await slowRealm(onTooSlow)
    frames(2400)
    expect(onTooSlow).not.toHaveBeenCalled()
    frames(2400)
    expect(onTooSlow).toHaveBeenCalledOnce()
    realm.dispose()
  })

  it('is not told so for a slow spell after the first half minute', async () => {
    const onTooSlow = vi.fn()
    const { realm, frames } = await slowRealm(onTooSlow)
    now = 30000
    Object.assign(realm, { windowStart: now })
    frames(10000)
    expect(onTooSlow).not.toHaveBeenCalled()
    realm.dispose()
  })
})
