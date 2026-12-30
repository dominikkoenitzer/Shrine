import * as THREE from 'three'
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
      dispatch: (type: string, extra: object = {}) => {
        for (const fn of on.get(type) ?? []) fn({ type, preventDefault: () => {}, ...extra } as Event)
      },
    }
  }
  class FakeRenderer {
    debug = { checkShaderErrors: false }
    shadowMap = { enabled: false, type: 0, autoUpdate: true, needsUpdate: false }
    capabilities = { getMaxAnisotropy: () => 16 }
    domElement = Object.assign(listeners(), { style: {} as Record<string, string>, remove: vi.fn() })
    dispose = vi.fn()
    setPixelRatio = vi.fn()
    setSize = vi.fn()
    compileAsync = vi.fn(async () => {})
    getRenderTarget = () => null
    setRenderTarget = vi.fn()
    info = { programs: [] }
    getContext() {
      return { getExtension: () => null }
    }
  }
  return { listeners, FakeRenderer }
})

vi.mock('three', async (importOriginal) => ({ ...(await importOriginal<typeof import('three')>()), WebGLRenderer: fake.FakeRenderer }))
// the sun and an empty sky are there at once; the scans never arrive
vi.mock('./sky', async (importOriginal) => {
  const { Object3D } = await import('three')
  return { ...(await importOriginal<typeof import('./sky')>()), sunKnown: Promise.resolve(), buildSky: async () => ({ mesh: new Object3D(), environment: null, dispose: () => {} }) }
})
vi.mock('./assets', async (importOriginal) => ({ ...(await importOriginal<typeof import('./assets')>()), prefetchSets: () => {}, upgradeTextures: () => new Promise(() => {}) }))
vi.mock('./rocks', async (importOriginal) => ({ ...(await importOriginal<typeof import('./rocks')>()), prefetchScans: () => {} }))

beforeEach(() => {
  vi.stubGlobal('location', { search: '' })
  vi.stubGlobal('history', { state: null, pushState: () => {}, replaceState: () => {}, back: () => {} })
  vi.stubGlobal('window', Object.assign(fake.listeners(), { matchMedia: () => ({ matches: false }), innerWidth: 390, innerHeight: 844, devicePixelRatio: 1, setTimeout, clearTimeout, open: vi.fn() }))
  vi.stubGlobal('document', Object.assign(fake.listeners(), { hidden: false, documentElement: { dataset: { season: 'none' } } }))
  vi.stubGlobal('screen', { width: 390, height: 844 })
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

const container = () => ({ appendChild: vi.fn(), clientWidth: 390, clientHeight: 844 }) as unknown as HTMLElement

async function realmOnScreen() {
  const { Realm } = await import('./realm')
  const realm = new Realm(container(), { tier: 'phone', reducedMotion: true })
  const el = (realm as unknown as { renderer: { domElement: ReturnType<typeof fake.listeners> & Record<string, unknown> } }).renderer.domElement
  el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 390, height: 844 })
  const look = (realm as unknown as { look: { drag: number } }).look
  return { realm, el, look }
}

describe('a second finger on the screen', () => {
  const touch = { pointerType: 'touch', clientY: 400, button: 0 }

  it('does not turn the head by the distance between the fingers', async () => {
    const { el, look } = await realmOnScreen()
    el.dispatch('pointerdown', { ...touch, pointerId: 1, isPrimary: true, clientX: 100, timeStamp: 0 })
    el.dispatch('pointerdown', { ...touch, pointerId: 2, isPrimary: false, clientX: 300, timeStamp: 10 })
    expect(look.drag).toBe(0)
    // the finger that came last turns the head by its own travel, the other by nothing
    el.dispatch('pointermove', { ...touch, pointerId: 2, isPrimary: false, clientX: 320, timeStamp: 20 })
    el.dispatch('pointermove', { ...touch, pointerId: 1, isPrimary: true, clientX: 102, timeStamp: 30 })
    expect(look.drag).toBeCloseTo((-20 / 390) * 2.6, 9)
  })

  async function atRack() {
    const { realm, el } = await realmOnScreen()
    const inner = realm as unknown as { ready: boolean; parts: unknown[] }
    inner.ready = true
    const tap = vi.fn(() => true)
    inner.parts.push({ object: new THREE.Object3D(), update() {}, dispose() {}, hover() {}, pointing: false, tap })
    realm.visit('rack')
    return { el, tap }
  }

  it('makes no tap of a pinch, whichever finger travels', async () => {
    for (const moving of [1, 2]) {
      const { el, tap } = await atRack()
      el.dispatch('pointerdown', { ...touch, pointerId: 1, isPrimary: true, clientX: 100, timeStamp: 0 })
      el.dispatch('pointerdown', { ...touch, pointerId: 2, isPrimary: false, clientX: 300, timeStamp: 10 })
      el.dispatch('pointermove', { ...touch, pointerId: moving, isPrimary: moving === 1, clientX: moving === 1 ? 40 : 360, timeStamp: 20 })
      el.dispatch('pointerup', { ...touch, pointerId: 2, isPrimary: false, clientX: moving === 1 ? 300 : 360, timeStamp: 30 })
      el.dispatch('pointerup', { ...touch, pointerId: 1, isPrimary: true, clientX: moving === 1 ? 40 : 100, timeStamp: 40 })
      expect(tap, `finger ${moving} travels`).not.toHaveBeenCalled()
    }
  })

  it('still taps a plaque while a thumb rests on the screen', async () => {
    const { el, tap } = await atRack()
    el.dispatch('pointerdown', { ...touch, pointerId: 1, isPrimary: true, clientX: 10, timeStamp: 0 })
    el.dispatch('pointerdown', { ...touch, pointerId: 2, isPrimary: false, clientX: 195, timeStamp: 10 })
    el.dispatch('pointerup', { ...touch, pointerId: 2, isPrimary: false, clientX: 195, timeStamp: 20 })
    expect(tap).toHaveBeenCalledOnce()
    el.dispatch('pointerup', { ...touch, pointerId: 1, isPrimary: true, clientX: 10, timeStamp: 30 })
    expect(tap).toHaveBeenCalledOnce()
  })
})

describe('a press whose release never came', () => {
  it('leaves the mouse working on the next press', async () => {
    const { realm, el, look } = await realmOnScreen()
    const inner = realm as unknown as { ready: boolean; parts: unknown[] }
    inner.ready = true
    const tap = vi.fn(() => true)
    inner.parts.push({ object: new THREE.Object3D(), update() {}, dispose() {}, hover() {}, pointing: false, tap })
    realm.visit('rack')
    const mouse = { pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0, clientX: 195, clientY: 300 }
    el.dispatch('pointerdown', { ...mouse, timeStamp: 0 })
    // the pointerup is lost; the next press and release are a click
    el.dispatch('pointerdown', { ...mouse, timeStamp: 100 })
    el.dispatch('pointerup', { ...mouse, timeStamp: 110 })
    expect(tap).toHaveBeenCalledOnce()
    // and moving the mouse afterwards only aims, it does not drag the head
    el.dispatch('pointermove', { ...mouse, clientX: 260, timeStamp: 120 })
    expect(look.drag).toBe(0)
  })
})

describe('a pinch at the shrine', () => {
  it('does not ring the bell with the jump from one finger to the other', async () => {
    const { realm, el } = await realmOnScreen()
    const inner = realm as unknown as { ready: boolean; parts: unknown[] }
    inner.ready = true
    const ring = vi.fn()
    inner.parts.push({ kind: 'Shrine', object: new THREE.Object3D(), update() {}, dispose() {}, ring })
    realm.visit('shrine')
    const touch = { pointerType: 'touch', button: 0, clientY: 422 }
    el.dispatch('pointerdown', { ...touch, pointerId: 1, isPrimary: true, clientX: 10, timeStamp: 0 })
    el.dispatch('pointerdown', { ...touch, pointerId: 2, isPrimary: false, clientX: 195, timeStamp: 10 })
    el.dispatch('pointermove', { ...touch, pointerId: 1, isPrimary: true, clientX: 60, timeStamp: 20 })
    el.dispatch('pointerup', { ...touch, pointerId: 2, isPrimary: false, clientX: 195, timeStamp: 40 })
    for (const [push] of ring.mock.calls) expect(Math.abs(push as number)).toBeLessThan(0.05)
  })
})

describe('a right click', () => {
  it('opens no plaque at the rack and goes nowhere from the path', async () => {
    const { realm, el } = await realmOnScreen()
    const inner = realm as unknown as { ready: boolean; parts: unknown[] }
    inner.ready = true
    const tap = vi.fn(() => true)
    inner.parts.push({ object: new THREE.Object3D(), update() {}, dispose() {}, hover() {}, pointing: false, tap })
    const right = { pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 2, clientX: 195, clientY: 300, timeStamp: 0 }
    el.dispatch('pointerdown', right)
    el.dispatch('pointerup', right)
    expect(realm.place).toBe(null)
    realm.visit('rack')
    el.dispatch('pointerdown', right)
    el.dispatch('pointerup', right)
    expect(tap).not.toHaveBeenCalled()
    // the left button still taps
    el.dispatch('pointerdown', { ...right, button: 0 })
    el.dispatch('pointerup', { ...right, button: 0 })
    expect(tap).toHaveBeenCalledOnce()
  })
})

describe('a touch the browser takes away', () => {
  it('ends the press: no tap, and the next finger turns the head alone', async () => {
    const { realm, el, look } = await realmOnScreen()
    const inner = realm as unknown as { ready: boolean; parts: unknown[]; drag: unknown; held: Map<number, unknown> }
    inner.ready = true
    const tap = vi.fn(() => true)
    inner.parts.push({ object: new THREE.Object3D(), update() {}, dispose() {}, hover() {}, pointing: false, tap })
    realm.visit('rack')
    const touch = { pointerType: 'touch', button: 0, clientX: 100, clientY: 300 }
    el.dispatch('pointerdown', { ...touch, pointerId: 1, isPrimary: true, timeStamp: 0 })
    el.dispatch('pointercancel', { ...touch, pointerId: 1, isPrimary: true, timeStamp: 10 })
    expect(inner.drag).toBe(null)
    el.dispatch('pointerdown', { ...touch, pointerId: 2, isPrimary: true, timeStamp: 100 })
    expect(inner.held.size).toBe(0)
    expect(look.drag).toBe(0)
    el.dispatch('pointercancel', { ...touch, pointerId: 2, isPrimary: true, timeStamp: 110 })
    expect(tap).not.toHaveBeenCalled()
  })
})

describe('the mouse moving while the garden loads', () => {
  it('does not count as the first look, so the hint still shows once the garden is there', async () => {
    const { Realm } = await import('./realm')
    const onMove = vi.fn()
    const realm = new Realm(container(), { tier: 'phone', reducedMotion: true, onMove })
    const el = (realm as unknown as { renderer: { domElement: ReturnType<typeof fake.listeners> & Record<string, unknown> } }).renderer.domElement
    el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 390, height: 844 })
    const mouse = { pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0, clientY: 300 }
    // toward the right edge over the start picture, then a drag across it
    el.dispatch('pointermove', { ...mouse, clientX: 380, timeStamp: 0 })
    el.dispatch('pointerdown', { ...mouse, clientX: 380, timeStamp: 10 })
    el.dispatch('pointermove', { ...mouse, clientX: 300, timeStamp: 20 })
    el.dispatch('pointerup', { ...mouse, clientX: 300, timeStamp: 30 })
    expect(onMove).not.toHaveBeenCalled()
    // once the garden is there the same move is a look
    ;(realm as unknown as { ready: boolean }).ready = true
    el.dispatch('pointermove', { ...mouse, clientX: 385, timeStamp: 40 })
    expect(onMove).toHaveBeenCalled()
  })

  it('counts a drag begun while loading as a look once the garden is there', async () => {
    const { Realm } = await import('./realm')
    const onMove = vi.fn()
    const realm = new Realm(container(), { tier: 'phone', reducedMotion: true, onMove })
    const el = (realm as unknown as { renderer: { domElement: ReturnType<typeof fake.listeners> & Record<string, unknown> } }).renderer.domElement
    el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 390, height: 844 })
    const touch = { pointerType: 'touch', pointerId: 1, isPrimary: true, button: 0, clientY: 300 }
    el.dispatch('pointerdown', { ...touch, clientX: 100, timeStamp: 0 })
    el.dispatch('pointermove', { ...touch, clientX: 150, timeStamp: 10 })
    expect(onMove).not.toHaveBeenCalled()
    ;(realm as unknown as { ready: boolean }).ready = true
    el.dispatch('pointermove', { ...touch, clientX: 200, timeStamp: 20 })
    expect(onMove).toHaveBeenCalled()
  })
})
