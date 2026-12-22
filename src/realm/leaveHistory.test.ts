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

// the session history of one tab, which came to the garden from another
// page: each entry has its page and state. As in a browser, back() moves only
// when the task ends, and only a step within the garden's page fires popstate.
function fakeHistory(win: ReturnType<typeof fake.listeners>) {
  const entries: { page: string; state: unknown }[] = [
    { page: 'before', state: null },
    { page: 'garden', state: null },
  ]
  let index = 1
  return {
    get state() {
      return entries[index].state
    },
    get page() {
      return entries[index].page
    },
    get length() {
      return entries.length
    },
    get index() {
      return index
    },
    pushState(state: unknown) {
      entries.splice(index + 1, entries.length, { page: 'garden', state })
      index++
    },
    replaceState(state: unknown) {
      entries[index].state = state
    },
    back() {
      setTimeout(() => {
        if (index === 0) return
        const from = entries[index].page
        index--
        if (entries[index].page === from) win.dispatch('popstate')
      }, 0)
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
    expect(history.length).toBe(3)
    expect(history.index).toBe(2)
    // a file fails and the page shows the still view instead
    realm.dispose()
    await wait(5)
    expect(history.index).toBe(1)
    expect(history.state).toBe(null)
    history.back()
    await wait(5)
    expect(history.page).toBe('before')
  })

  it('leaves history alone when the view is on the path', async () => {
    const { Realm } = await import('./realm')
    const realm = new Realm(container(), { tier: 'high', reducedMotion: false })
    realm.dispose()
    await wait(5)
    expect(history.length).toBe(2)
    expect(history.index).toBe(1)
    expect(history.page).toBe('garden')
  })

  it('a scene built again after a lost GPU starts on the path, with no step left behind', async () => {
    const { Realm } = await import('./realm')
    const old = new Realm(container(), { tier: 'high', reducedMotion: false })
    old.visit('pond')
    // the page drops the scene and builds the next one before the step is taken back
    old.dispose()
    const next = new Realm(container(), { tier: 'high', reducedMotion: false })
    await wait(5)
    expect(next.place).toBe(null)
    expect(history.index).toBe(1)
    // the new scene's own close view still comes back with one back
    next.visit('pond')
    expect(next.place).toBe('pond')
    history.back()
    await wait(5)
    expect(next.place).toBe(null)
    expect(history.page).toBe('garden')
    next.dispose()
    await wait(5)
    expect(history.index).toBe(1)
  })
})
