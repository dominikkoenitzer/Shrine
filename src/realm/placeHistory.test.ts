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
    getContext() {
      return { getExtension: () => null }
    }
  }
  return { listeners, FakeRenderer }
})

vi.mock('three', async (importOriginal) => ({ ...(await importOriginal<typeof import('three')>()), WebGLRenderer: fake.FakeRenderer }))

// the session history of one tab: entries survive a reload, popstate fires on back
function tabHistory(win: ReturnType<typeof fake.listeners>) {
  const entries: unknown[] = [null]
  let at = 0
  return {
    entries,
    get state() {
      return entries[at]
    },
    pushState(state: unknown) {
      entries.splice(at + 1, entries.length, state)
      at++
    },
    replaceState(state: unknown) {
      entries[at] = state
    },
    back() {
      if (at === 0) return
      at--
      win.dispatch('popstate')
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

    expect(realm.place).toBe(null)
  })
})
