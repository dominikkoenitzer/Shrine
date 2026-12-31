import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The page run without a browser: React's hooks are stand-ins that keep refs and collect effects, the realm records what it is told.
const fake = vi.hoisted(() => {
  const hooks = { refs: [] as { current: unknown }[], effects: [] as (() => void | (() => void))[], next: 0 }
  const realms: FakeRealm[] = []
  class FakeRealm {
    tier = 'high'
    sound = false
    // where the eyes are; a focused link takes them to the rack, as Realm.visit does
    place: string | null = null
    focusLink = vi.fn((index: number | null) => {
      if (index !== null) this.place = 'rack'
    })
    dispose = vi.fn()
    setSound() {}
    built: () => void = () => {}
    constructor() {
      realms.push(this)
    }
    start() {
      return new Promise<void>((resolve) => (this.built = resolve))
    }
  }
  return { hooks, realms, FakeRealm }
})

vi.mock('react', () => ({
  useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => {}],
  useRef: (value: unknown) => (fake.hooks.refs[fake.hooks.next++] ??= { current: value }),
  useEffect: (fn: () => void | (() => void)) => void fake.hooks.effects.push(fn),
}))
vi.mock('../realm/realm', () => ({ Realm: fake.FakeRealm }))
vi.mock('../realm/island', () => ({ buildIsland: () => {}, prepareIsland: () => {} }))
vi.mock('../realm/season', () => ({ loadDress: () => Promise.resolve(), posterFolder: () => '/realm' }))

beforeEach(() => {
  fake.hooks.refs.length = 0
  fake.hooks.effects.length = 0
  fake.hooks.next = 0
  fake.realms.length = 0
  vi.stubGlobal('location', { search: '' })
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }), addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout })
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ getExtension: () => null }) }) })
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => setTimeout(fn, 0))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

type Node = { type?: unknown; props?: { children?: unknown; className?: string; ref?: { current: unknown }; onFocus?: () => void; onBlur?: () => void } }

function find(node: unknown, test: (n: Node) => boolean, into: Node[] = []): Node[] {
  if (Array.isArray(node)) for (const n of node) find(n, test, into)
  else if (node && typeof node === 'object') {
    const n = node as Node
    if (test(n)) into.push(n)
    find(n.props?.children, test, into)
  }
  return into
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

// the page drawn once, its elements in place, and its effects run; returns the links and the scene effect
async function page() {
  const { default: Sando } = await import('./Sando')
  const tree = Sando()
  for (const n of find(tree, (n) => !!n.props?.ref)) n.props!.ref!.current = { addEventListener() {}, removeEventListener() {}, style: {}, dataset: {} }
  const links = find(tree, (n) => n.type === 'a')
  const [, , scene] = fake.hooks.effects
  return { links, scene: scene! }
}

describe('a written link that holds focus', () => {
  it('turns its plaque once the garden is built, when it was focused before the scene existed', async () => {
    const { links, scene } = await page()
    scene()
    // focused by keyboard while the scene's code still loads
    links[1]!.props!.onFocus!()
    await settle()
    const [realm] = fake.realms
    realm!.built()
    await settle()
    expect(realm!.focusLink).toHaveBeenLastCalledWith(1)
  })

  it('turns its plaque in a scene built anew after the GPU was lost', async () => {
    const { links, scene } = await page()
    const leave = scene() as () => void
    await settle()
    fake.realms[0]!.built()
    await settle()
    links[2]!.props!.onFocus!()
    expect(fake.realms[0]!.focusLink).toHaveBeenLastCalledWith(2)
    // the page drops the scene and builds it again; the link keeps its focus and fires nothing
    leave()
    scene()
    await settle()
    const again = fake.realms[1]!
    again.built()
    await settle()
    expect(again.focusLink).toHaveBeenLastCalledWith(2)
  })

  it('leaves the visitor where they went when they left the rack with Escape while the garden loads', async () => {
    const { links, scene } = await page()
    scene()
    await settle()
    const [realm] = fake.realms
    links[1]!.props!.onFocus!()
    expect(realm!.focusLink).toHaveBeenCalledTimes(1)
    // Escape: the realm goes back to the path, the link keeps focus
    realm!.place = null
    realm!.built()
    await settle()
    expect(realm!.focusLink).toHaveBeenCalledTimes(1)
  })

  it('does not take the visitor back to the rack in a rebuilt scene after they left it', async () => {
    const { links, scene } = await page()
    const leave = scene() as () => void
    await settle()
    fake.realms[0]!.built()
    await settle()
    links[2]!.props!.onFocus!()
    fake.realms[0]!.place = null
    leave()
    scene()
    await settle()
    const again = fake.realms[1]!
    again.built()
    await settle()
    expect(again.focusLink).not.toHaveBeenCalled()
  })

  it('leaves the plaques alone once the link has lost focus again', async () => {
    const { links, scene } = await page()
    scene()
    links[0]!.props!.onFocus!()
    links[0]!.props!.onBlur!()
    await settle()
    const [realm] = fake.realms
    realm!.built()
    await settle()
    expect(realm!.focusLink).not.toHaveBeenCalledWith(0)
  })
})
