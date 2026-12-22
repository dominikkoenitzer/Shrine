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
  class FakeRenderer {
    debug = { checkShaderErrors: false }
    shadowMap = { enabled: false, type: 0, autoUpdate: true, needsUpdate: false }
    capabilities = { getMaxAnisotropy: () => 16 }
    domElement = Object.assign(listeners(), { style: {} as Record<string, string>, remove: () => {} })
    dispose() {}
    forceContextLoss() {}
    setPixelRatio() {}
    setSize() {}
    getContext() {
      return { getExtension: () => null }
    }
  }
  return { listeners, FakeRenderer }
})

vi.mock('three', async (importOriginal) => ({ ...(await importOriginal<typeof import('three')>()), WebGLRenderer: fake.FakeRenderer }))

// the session history of one tab: a list of states and where the tab is in it
function fakeHistory(win: ReturnType<typeof fake.listeners>) {
  const entries: unknown[] = [null]
  let index = 0
  return {
    get state() {
      return entries[index]
    },
    get length() {
      return entries.length
    },
    get index() {
      return index
    },
    pushState(state: unknown) {
      entries.splice(index + 1, entries.length, state)
      index++
    },
    replaceState(state: unknown) {
      entries[index] = state
    },
    back() {
      if (index === 0) return
      index--
      setTimeout(() => win.dispatch('popstate'), 0)
    },
  }
}

let history: ReturnType<typeof fakeHistory>

beforeEach(() => {
  const win = Object.assign(fake.listeners(), { matchMedia: () => ({ matches: false }), innerWidth: 800, innerHeight: 600, devicePixelRatio: 1, setTimeout, clearTimeout })
  history = fakeHistory(win)
  vi.stubGlobal('location', { search: '' })
  vi.stubGlobal('window', win)
  vi.stubGlobal('history', history)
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

const container = () => ({ appendChild: () => {}, clientWidth: 800, clientHeight: 600 }) as unknown as HTMLElement
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

describe('history when the scene is dropped', () => {
  it('takes back the step of a close view, so the first back leaves the page', async () => {
    const { Realm } = await import('./realm')
    const realm = new Realm(container(), { tier: 'high', reducedMotion: false })
    // a keyboard visitor tabs to a link while the scene still loads
    realm.focusLink(0)
    expect(history.length).toBe(2)
    expect(history.index).toBe(1)
    // a file fails and the page shows the still view instead
    realm.dispose()
    await wait(5)
    expect(history.index).toBe(0)
  })

  it('leaves history alone when the view is on the path', async () => {
    const { Realm } = await import('./realm')
    const realm = new Realm(container(), { tier: 'high', reducedMotion: false })
    realm.dispose()
    await wait(5)
    expect(history.length).toBe(1)
    expect(history.index).toBe(0)
  })
})
