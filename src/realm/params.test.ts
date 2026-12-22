import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import html from '../../index.html?raw'
import { type Calendar, pickSeason, posterFolder, wornSeason } from './season'

// What the page reads from its address and from the browser at start, fed
// odd input: it must open with the defaults, never throw, and never write
// the address's text into the page.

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
    forceContextLoss = vi.fn()
    setPixelRatio = vi.fn()
    setSize = vi.fn()
    getContext() {
      return { getExtension: () => null }
    }
  }
  return { listeners, FakeRenderer }
})

vi.mock('three', async (importOriginal) => ({ ...(await importOriginal<typeof import('three')>()), WebGLRenderer: fake.FakeRenderer }))

// one tab's session history as the browser keeps it: a step's state is a
// copy that survives a reload, a new step drops the ones ahead, and back
// moves a task later and then fires popstate with the step's state
function fakeHistory(entries: unknown[] = [null]) {
  let at = entries.length - 1
  const win = window as unknown as ReturnType<typeof fake.listeners>
  return {
    entries,
    get state() {
      return entries[at]
    },
    pushState(state: unknown) {
      entries.splice(at + 1, Infinity, structuredClone(state))
      at++
    },
    replaceState(state: unknown) {
      entries[at] = structuredClone(state)
    },
    back() {
      setTimeout(() => {
        if (at === 0) return
        at--
        win.dispatch('popstate', { state: entries[at] })
      }, 0)
    },
  }
}

const LONG = 'x'.repeat(100_000)
// what an address can carry, as it reaches the code: unknown, empty, twice,
// wrong case, very long, markup and script
const ODD = ['', 'nonsense', 'ULTRA', 'Phone', ' high', LONG, '<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', '__proto__', 'constructor', '%00', '../../etc']

beforeEach(() => {
  vi.stubGlobal('location', { search: '' })
  vi.stubGlobal('window', Object.assign(fake.listeners(), { matchMedia: () => ({ matches: false }), innerWidth: 800, innerHeight: 600, devicePixelRatio: 1, setTimeout, clearTimeout }))
  vi.stubGlobal('document', Object.assign(fake.listeners(), { hidden: false, documentElement: { dataset: { season: 'none' } } }))
  vi.stubGlobal('screen', { width: 1920, height: 1080 })
  vi.stubGlobal('navigator', { hardwareConcurrency: 8, deviceMemory: 8, userAgent: 'test' })
  vi.stubGlobal('history', fakeHistory())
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
const renderer = () => new fake.FakeRenderer() as unknown as import('three').WebGLRenderer

describe('?tier', () => {
  it('takes the three names as written', async () => {
    const { detectTier } = await import('./realm')
    for (const tier of ['ultra', 'high', 'phone']) {
      vi.stubGlobal('location', { search: `?tier=${tier}` })
      expect(detectTier(renderer())).toBe(tier)
    }
  })

  it('measures the device for anything else', async () => {
    const { detectTier } = await import('./realm')
    for (const odd of ODD) {
      vi.stubGlobal('location', { search: `?tier=${encodeURIComponent(odd)}` })
      expect(detectTier(renderer()), odd.slice(0, 40)).toBe('high')
    }
    vi.stubGlobal('location', { search: '?tier' })
    expect(detectTier(renderer())).toBe('high')
  })

  it('takes the first when given twice', async () => {
    const { detectTier } = await import('./realm')
    vi.stubGlobal('location', { search: '?tier=phone&tier=ultra' })
    expect(detectTier(renderer())).toBe('phone')
    vi.stubGlobal('location', { search: '?tier=bogus&tier=ultra' })
    expect(detectTier(renderer())).toBe('high')
  })
})

describe('?uncapped, ?nobudget and ?debug', () => {
  it('opens the realm whatever they hold', async () => {
    for (const odd of ODD) {
      vi.resetModules()
      const q = encodeURIComponent(odd)
      vi.stubGlobal('location', { search: `?uncapped=${q}&nobudget=${q}&debug=${q}&skip=${q}&uncapped&tier=${q}` })
      const { Realm } = await import('./realm')
      const realm = new Realm(container(), { reducedMotion: false })
      expect(realm.tier).toBe('high')
      realm.dispose()
    }
  })
})

// a made-up calendar, so the checks do not hang on today's date
const ONE: Record<string, Calendar> = { halloween: { from: [10, 27], to: [11, 11], priority: 0, poster: true } }
const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].find((m) => m[1].includes("get('season')"))![1]

// run the poster script on a stand-in page and keep every text it writes
function posterPage(search: string, now: Date) {
  const written: string[] = []
  const FixedDate = class extends Date {
    constructor() {
      super(now.getTime())
    }
  }
  const el = () =>
    new Proxy({ setAttribute: (_: string, value: string) => void written.push(value) } as Record<string, unknown>, {
      set: (target, key, value) => {
        written.push(String(value))
        target[key as string] = value
        return true
      },
    })
  const document = {
    getElementById: () => ({ textContent: JSON.stringify(ONE) }),
    documentElement: { setAttribute: (_: string, value: string) => void written.push(value) },
    createElement: el,
    head: { append: () => {} },
  }
  new Function('location', 'Date', 'document', inline)({ search }, FixedDate, document)
  return written
}

describe('?season', () => {
  const inside = new Date(2026, 9, 30, 12)
  const outside = new Date(2026, 5, 1, 12)

  it('goes by the date for anything it does not know', () => {
    for (const odd of [...ODD, 'HALLOWEEN', 'Halloween', 'NONE', 'None']) {
      const search = `?season=${encodeURIComponent(odd)}`
      expect(pickSeason(inside, search, ONE), odd.slice(0, 40)).toBe('halloween')
      expect(pickSeason(outside, search, ONE), odd.slice(0, 40)).toBeNull()
    }
  })

  it('takes the first when given twice, in the script and in season.ts alike', () => {
    expect(pickSeason(outside, '?season=halloween&season=none', ONE)).toBe('halloween')
    expect(pickSeason(inside, '?season=none&season=halloween', ONE)).toBeNull()
    expect(posterPage('?season=halloween&season=none', outside)[0]).toBe('halloween')
    expect(posterPage('?season=none&season=halloween', inside)[0]).toBe('none')
  })

  it('never writes its text into the page', () => {
    for (const odd of ODD) {
      for (const now of [inside, outside]) {
        const written = posterPage(`?season=${encodeURIComponent(odd)}&season=halloween`, now)
        expect(written[0]).toBe(now === inside ? 'halloween' : 'none')
        for (const text of written) {
          if (odd.length > 3) expect(text.includes(odd), text.slice(0, 40)).toBe(false)
          expect(text).not.toMatch(/[<>"]/)
        }
      }
    }
  })

  it('trusts only a known name left on the root element', () => {
    for (const odd of ODD) expect(wornSeason(odd, outside, '', ONE)).toBeNull()
    expect(wornSeason(undefined, outside, '', ONE)).toBeNull()
    expect(posterFolder('<script>', ONE)).toBe('/realm')
    expect(posterFolder('__proto__', ONE)).toBe('/realm')
  })
})

describe('the history entry the browser keeps', () => {
  type Inner = { look: { place: string | null; update(dt: number): unknown }; visit(place: string | null): void }
  const back = () => new Promise((resolve) => {
    history.back()
    setTimeout(resolve, 0)
  })

  it('goes home for a place it does not know or a state of the wrong shape', async () => {
    const { Realm } = await import('./realm')
    for (const state of [{ sandoPlace: 'torii' }, { sandoPlace: 'toString' }, { sandoPlace: '__proto__' }, { sandoPlace: 42 }, { sandoPlace: ['pond'] }, { sandoPlace: { x: 1 } }, 'pond', 7, null]) {
      // a step before the page's own holds a state the garden did not write
      const tab = fakeHistory([state, null])
      vi.stubGlobal('history', tab)
      const realm = new Realm(container(), { tier: 'high', reducedMotion: false })
      const inner = realm as unknown as Inner
      inner.visit('pond')
      await back()
      expect(inner.look.place).toBeNull()
      await back()
      expect(tab.state, JSON.stringify(state)).toEqual(state)
      expect(() => inner.look.update(0.016), JSON.stringify(state)).not.toThrow()
      expect(inner.look.place, JSON.stringify(state)).toBeNull()
      // going home took no new step
      expect(tab.entries, JSON.stringify(state)).toEqual([state, null, { sandoPlace: 'pond' }])
      realm.dispose()
    }
  })
})
