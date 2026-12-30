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
    domElement = Object.assign(listeners(), { style: {} as Record<string, string>, remove: vi.fn(), getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) })
    dispose = vi.fn()
    forceContextLoss = vi.fn()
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

// the session history of one tab: entries survive a reload; back moves and
// fires popstate a task later, as a browser does for a step in the same page
function tabHistory(win: ReturnType<typeof fake.listeners>) {
  const entries: unknown[] = [null]
  let at = 0
  return {
    entries,
    get state() {
      return entries[at]
    },
    get index() {
      return at
    },
    pushState(state: unknown) {
      entries.splice(at + 1, entries.length, state)
      at++
    },
    replaceState(state: unknown) {
      entries[at] = state
    },
    back() {
      setTimeout(() => {
        if (at === 0) return
        at--
        win.dispatch('popstate')
      }, 0)
    },
    forward() {
      setTimeout(() => {
        if (at === entries.length - 1) return
        at++
        win.dispatch('popstate')
      }, 0)
    },
  }
}

let win: ReturnType<typeof fake.listeners>
let tab: ReturnType<typeof tabHistory>

beforeEach(() => {
  win = fake.listeners()
  tab = tabHistory(win)
  vi.stubGlobal('location', { search: '' })
  vi.stubGlobal('history', tab)
  vi.stubGlobal('window', Object.assign(win, { matchMedia: () => ({ matches: false }), innerWidth: 800, innerHeight: 600, devicePixelRatio: 1, setTimeout, clearTimeout }))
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

// lets a back step land
const popped = () => new Promise((resolve) => setTimeout(resolve, 0))

const container = () => ({ appendChild: vi.fn(), clientWidth: 800, clientHeight: 600 }) as unknown as HTMLElement

describe('the close views and the browser history', () => {
  it('goes home on Escape after a reload made in a close view', async () => {
    const { Realm } = await import('./realm')
    // the visitor was at the rack when the page was reloaded
    tab.pushState({ sandoPlace: 'rack' })
    const realm = new Realm(container(), { tier: 'high', reducedMotion: true })
    expect(realm.place).toBe(null)

    realm.visit('pond')
    win.dispatch('keydown', { key: 'Escape' })
    await popped()
    expect(realm.place).toBe(null)

    // and back from the path does not reach the old close view
    tab.back()
    await popped()
    expect(realm.place).toBe(null)
  })

  it('keeps the close view a link took the keyboard to while the garden was building', async () => {
    const { Realm } = await import('./realm')
    const realm = new Realm(container(), { tier: 'high', reducedMotion: false })
    const internals = realm as unknown as { tick: () => void; calibrate(): Promise<void>; look: { closeness: number }; pipeline: { precompile(): Promise<unknown> } }
    vi.spyOn(internals.pipeline, 'precompile').mockResolvedValue(undefined)
    // frames come, but none is drawn
    vi.stubGlobal('requestAnimationFrame', (fn: () => void) => (fn === internals.tick ? 1 : setTimeout(fn, 0)))
    const calibrate = internals.calibrate.bind(realm)
    let measured: string | null = 'not measured'
    vi.spyOn(internals, 'calibrate').mockImplementation(async () => {
      measured = realm.place
      await calibrate()
    })

    await realm.start(async () => {
      // the visitor tabs to a link before the garden shows
      realm.focusLink(0)
    })

    // the frame cost is measured at the start view, then the eyes are at the rack at once
    expect(measured).toBe(null)
    expect(realm.place).toBe('rack')
    expect(internals.look.closeness).toBe(1)
    win.dispatch('keydown', { key: 'Escape' })
    await popped()
    expect(realm.place).toBe(null)
  })

  // the warm-up shows each close view for a few frames; a link focused then
  // must not take that view for the visitor's own
  for (const shown of ['rack', 'pond', 'shrine'] as const) {
    it(`keeps the close view a link took the keyboard to while the warm-up showed the ${shown}`, async () => {
      const { Realm } = await import('./realm')
      const realm = new Realm(container(), { tier: 'high', reducedMotion: true })
      const internals = realm as unknown as { tick: () => void; pipeline: { precompile(): Promise<unknown> } }
      vi.spyOn(internals.pipeline, 'precompile').mockResolvedValue(undefined)
      let focused = false
      vi.stubGlobal('requestAnimationFrame', (fn: () => void) => {
        if (fn === internals.tick) return 1
        if (!focused && realm.place === shown) {
          focused = true
          realm.focusLink(0)
        }
        return setTimeout(fn, 0)
      })

      await realm.start(async () => {})

      expect(focused).toBe(true)
      expect(realm.place).toBe('rack')
      expect(tab.entries).toEqual([null, { sandoPlace: 'rack' }])
      win.dispatch('keydown', { key: 'Escape' })
      await popped()
      expect(realm.place).toBe(null)
      expect(tab.state).toBe(null)
    })
  }

  // a step before the page's own holds a state the garden did not write, and
  // the visitor steps back to it while the screen is still dark
  function backDuringWarmUp(realm: import('./realm').Realm, then?: () => void) {
    const internals = realm as unknown as { tick: () => void; pipeline: { precompile(): Promise<unknown> } }
    vi.spyOn(internals.pipeline, 'precompile').mockResolvedValue(undefined)
    let frames = 0
    vi.stubGlobal('requestAnimationFrame', (fn: () => void) => {
      if (fn === internals.tick) return 1
      frames++
      if (frames === 1) tab.back()
      if (frames === 4) then?.()
      return setTimeout(fn, 0)
    })
  }

  it('starts on the path when a back step in the warm-up lands on a place it does not know', async () => {
    const { Realm } = await import('./realm')
    tab.replaceState({ sandoPlace: 'torii' })
    tab.pushState(null)
    const realm = new Realm(container(), { tier: 'high', reducedMotion: true })
    backDuringWarmUp(realm)

    await realm.start(async () => {})

    expect(tab.state).toEqual({ sandoPlace: 'torii' })
    expect(realm.place).toBe(null)
    const look = (realm as unknown as { look: { update(dt: number): unknown } }).look
    expect(() => look.update(0.016)).not.toThrow()
  })

  it('takes a new step for a link focused after a back step in the warm-up reached a place it does not know', async () => {
    const { Realm } = await import('./realm')
    tab.replaceState({ sandoPlace: 'torii' })
    tab.pushState(null)
    const realm = new Realm(container(), { tier: 'high', reducedMotion: true })
    backDuringWarmUp(realm, () => realm.focusLink(0))

    await realm.start(async () => {})

    expect(realm.place).toBe('rack')
    expect(tab.entries).toEqual([{ sandoPlace: 'torii' }, { sandoPlace: 'rack' }])
    win.dispatch('keydown', { key: 'Escape' })
    await popped()
    expect(realm.place).toBe(null)
  })

  it('leaves the right button and the back and forward buttons to the browser', async () => {
    const THREE = await import('three')
    const { Realm } = await import('./realm')
    const realm = new Realm(container(), { tier: 'high', reducedMotion: true })
    // the rack, straight ahead of the camera
    const rack = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 1))
    rack.position.set(0, 0, -10)
    realm.add({ kind: 'EmaRack', object: rack, update() {}, dispose() {} } as never)
    Object.assign(realm, { ready: true })
    const canvas = realm.renderer.domElement as unknown as ReturnType<typeof fake.listeners>
    const press = (button: number) => {
      const e = { clientX: 400, clientY: 300, pointerType: 'mouse', pointerId: 1, button, timeStamp: 1000 }
      canvas.dispatch('pointerdown', e)
      canvas.dispatch('pointerup', { ...e, timeStamp: 1100 })
    }

    // the context menu and the back and forward buttons are the browser's
    press(2)
    press(3)
    press(4)
    expect(realm.place).toBe(null)
    expect(tab.entries).toEqual([null])

    press(0)
    expect(realm.place).toBe('rack')
    expect(tab.entries).toEqual([null, { sandoPlace: 'rack' }])
  })
})

// a reload, or a phone bringing back a tab it had dropped, while a close view
// was open: the page loads anew on the step that close view took
describe('a reload made in a close view', () => {
  // the browser's own word on which steps are in this page: all of them, as after a reload of a step of this page
  function sameDocument(same = true) {
    vi.stubGlobal('navigation', {
      get currentEntry() {
        return { index: tab.index }
      },
      entries: () => tab.entries.map((_, i) => ({ sameDocument: i === 0 ? false : i === tab.index || same })),
    })
  }
  async function reload() {
    vi.resetModules()
    const { Realm } = await import('./realm')
    return new Realm(container(), { tier: 'high', reducedMotion: true })
  }
  // the tab came to the garden from another page, then went to the rack
  function atTheRack() {
    tab.replaceState({ page: 'before' })
    tab.pushState(null)
    tab.pushState({ sandoPlace: 'rack' })
    sameDocument()
  }

  it('takes the step back, so the first back on the path leaves the garden', async () => {
    atTheRack()
    const realm = await reload()
    expect(realm.place).toBe(null)
    await popped()
    expect(realm.place).toBe(null)
    expect(tab.index).toBe(1)
    expect(tab.state).toBe(null)
  })

  it('opens the close view again on forward, and back from it returns to the path', async () => {
    atTheRack()
    const realm = await reload()
    await popped()
    tab.forward()
    await popped()
    expect(realm.place).toBe('rack')
    tab.back()
    await popped()
    expect(realm.place).toBe(null)
    expect(tab.index).toBe(1)
  })

  it('gives a close view taken before the step is back a step of its own', async () => {
    atTheRack()
    const realm = await reload()
    realm.focusLink(0)
    expect(realm.place).toBe('rack')
    await popped()
    expect(realm.place).toBe('rack')
    expect(tab.entries).toEqual([{ page: 'before' }, null, { sandoPlace: 'rack' }])
    expect(tab.index).toBe(2)
    win.dispatch('keydown', { key: 'Escape' })
    await popped()
    expect(realm.place).toBe(null)
    expect(tab.index).toBe(1)
  })

  it('stays on the path when a close view is left before the step is back', async () => {
    atTheRack()
    const realm = await reload()
    realm.visit('pond')
    win.dispatch('keydown', { key: 'Escape' })
    await popped()
    expect(realm.place).toBe(null)
    expect(tab.index).toBe(1)
    expect(tab.state).toBe(null)
  })

  it('goes back only once when the scene is dropped before the step is back', async () => {
    atTheRack()
    const realm = await reload()
    realm.visit('pond')
    realm.dispose()
    await popped()
    expect(tab.index).toBe(1)
  })

  it('takes the step back again after a second reload in a close view', async () => {
    atTheRack()
    const first = await reload()
    await popped()
    first.visit('shrine')
    expect(tab.index).toBe(2)
    const realm = await reload()
    await popped()
    expect(realm.place).toBe(null)
    expect(tab.index).toBe(1)
    expect(tab.state).toBe(null)
  })

  // where going back would load the page again, or the browser cannot say, the page stays as it was
  for (const how of ['another page', 'unknown'] as const) {
    it(`leaves history where it is when the step before is ${how === 'unknown' ? 'not known to be' : 'in'} ${how === 'unknown' ? 'in this page' : 'another page'}`, async () => {
      atTheRack()
      if (how === 'unknown') vi.stubGlobal('navigation', undefined)
      else sameDocument(false)
      const realm = await reload()
      await popped()
      expect(realm.place).toBe(null)
      expect(tab.index).toBe(2)
      expect(tab.state).toBe(null)
      realm.visit('pond')
      win.dispatch('keydown', { key: 'Escape' })
      await popped()
      expect(realm.place).toBe(null)
      expect(tab.index).toBe(2)
    })
  }
})
