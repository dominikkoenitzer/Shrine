import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A small stand-in for the browser's document, just enough for react-dom to mount the page in node.
const dom = vi.hoisted(() => {
  type Listener = { fn: (e: unknown) => void; capture: boolean }
  class FakeNode {
    childNodes: FakeNode[] = []
    parentNode: FakeNode | null = null
    listeners = new Map<string, Listener[]>()
    ownerDocument: unknown = null
    constructor(
      readonly nodeType: number,
      readonly nodeName: string,
    ) {}
    get firstChild() {
      return this.childNodes[0] ?? null
    }
    get lastChild() {
      return this.childNodes[this.childNodes.length - 1] ?? null
    }
    get nextSibling(): FakeNode | null {
      const siblings = this.parentNode?.childNodes ?? []
      return siblings[siblings.indexOf(this) + 1] ?? null
    }
    appendChild(child: FakeNode) {
      return this.insertBefore(child, null)
    }
    insertBefore(child: FakeNode, before: FakeNode | null) {
      child.parentNode?.removeChild(child)
      const at = before ? this.childNodes.indexOf(before) : -1
      if (at < 0) this.childNodes.push(child)
      else this.childNodes.splice(at, 0, child)
      child.parentNode = this
      return child
    }
    removeChild(child: FakeNode) {
      this.childNodes.splice(this.childNodes.indexOf(child), 1)
      child.parentNode = null
      return child
    }
    addEventListener(type: string, fn: (e: unknown) => void, opts?: boolean | { capture?: boolean }) {
      const capture = typeof opts === 'boolean' ? opts : !!opts?.capture
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), { fn, capture }])
    }
    removeEventListener(type: string, fn: (e: unknown) => void) {
      this.listeners.set(type, (this.listeners.get(type) ?? []).filter((l) => l.fn !== fn))
    }
    get textContent(): string {
      return this.childNodes.map((c) => c.textContent).join('')
    }
    set textContent(text: string) {
      for (const c of [...this.childNodes]) this.removeChild(c)
      if (text) this.appendChild(new FakeText(text))
    }
  }
  class FakeText extends FakeNode {
    constructor(public nodeValue: string) {
      super(3, '#text')
    }
    get data() {
      return this.nodeValue
    }
    set data(text: string) {
      this.nodeValue = text
    }
    override get textContent() {
      return this.nodeValue
    }
    override set textContent(text: string) {
      this.nodeValue = text
    }
  }
  class FakeElement extends FakeNode {
    attributes = new Map<string, string>()
    style: Record<string, unknown> = { setProperty: () => {}, removeProperty: () => {} }
    namespaceURI = 'http://www.w3.org/1999/xhtml'
    constructor(readonly tagName: string) {
      super(1, tagName)
    }
    setAttribute(name: string, value: unknown) {
      this.attributes.set(name, String(value))
    }
    getAttribute(name: string) {
      return this.attributes.get(name) ?? null
    }
    removeAttribute(name: string) {
      this.attributes.delete(name)
    }
    hasAttribute(name: string) {
      return this.attributes.has(name)
    }
    getContext() {
      const { renderer } = window.graphics
      return renderer === null ? null : { getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1 }), getParameter: () => renderer }
    }
  }
  const document = Object.assign(new FakeNode(9, '#document'), {
    activeElement: null,
    createElement: (tag: string) => {
      const el = new FakeElement(tag.toUpperCase())
      el.ownerDocument = document
      return el
    },
    createElementNS: (_ns: string, tag: string) => document.createElement(tag),
    createTextNode: (text: string) => {
      const t = new FakeText(text)
      t.ownerDocument = document
      return t
    },
    documentElement: new FakeElement('HTML'),
    body: new FakeElement('BODY'),
    defaultView: null as unknown,
  })
  document.documentElement.ownerDocument = document
  document.body.ownerDocument = document
  const window = Object.assign(new FakeNode(0, '#window'), {
    document,
    location: { search: '' },
    HTMLIFrameElement: class {},
    media: {} as Record<string, boolean>,
    graphics: { renderer: 'Mali-G78' as string | null },
    matchMedia: (query: string) => ({ matches: !!window.media[query] }),
    setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  })
  document.defaultView = window
  Object.assign(globalThis, { window, document, location: window.location, IS_REACT_ACT_ENVIRONMENT: true })
  // every element under a node, depth first
  const all = (node: FakeNode): FakeElement[] => node.childNodes.flatMap((c) => (c instanceof FakeElement ? [c, ...all(c)] : []))
  // an event as the browser hands it to the root's listeners, bubbling from its target
  const fire = (target: FakeNode, type: string, root: FakeNode) => {
    const event = { type, target, bubbles: true, cancelable: true, defaultPrevented: false, timeStamp: 0, button: 0, preventDefault() {}, stopPropagation() {} }
    for (const l of root.listeners.get(type) ?? []) l.fn(event)
  }
  return { window, document, FakeElement, all, fire }
})

// A stand-in for the scene: the page only builds it, starts it and passes it what it should do.
const scene = vi.hoisted(() => ({
  realms: [] as {
    opts: {
      reducedMotion: boolean
      onTooSlow?: () => void
      onSoundStopped?: () => void
    }
    sound: boolean
    setSound: (on: boolean) => void
    dispose: () => void
  }[],
  start: async () => {},
  construct: () => {},
}))

vi.mock('../realm/realm', () => ({
  Realm: class {
    tier = 'high'
    sound = false
    setSound = vi.fn((on: boolean) => {
      this.sound = on
    })
    dispose = vi.fn()
    focusLink = vi.fn()
    start = vi.fn(() => scene.start())
    constructor(
      _container: unknown,
      readonly opts: (typeof scene.realms)[number]['opts'],
    ) {
      scene.construct()
      scene.realms.push(this)
    }
  },
}))
vi.mock('../realm/island', () => ({ buildIsland: async () => {}, prepareIsland: () => {} }))
vi.mock('../realm/season', () => ({ loadDress: async () => {}, posterFolder: () => '/realm' }))

const { createElement, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { default: Sando } = await import('./Sando')

type Root = ReturnType<typeof createRoot>
let root: Root | null = null
let container = dom.document.createElement('div')

// mounts the page and lets the scene's dynamic imports and start settle
async function mount(): Promise<void> {
  container = dom.document.createElement('div')
  dom.document.body.appendChild(container)
  root = createRoot(container as unknown as HTMLElement)
  await act(async () => root!.render(createElement(Sando)))
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve()
  })
}

const soundSwitch = () => dom.all(container).find((el) => el.tagName === 'BUTTON') ?? null
const fallback = () => dom.all(container).some((el) => el.tagName === 'MAIN' && el.getAttribute('class') === 'sando-fallback')
const press = (key: string, more: Partial<KeyboardEvent> = {}) => {
  const e = { key, code: key.toLowerCase() === 'm' ? 'KeyM' : '', repeat: false, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...more }
  for (const l of dom.window.listeners.get('keydown') ?? []) l.fn(e)
}

beforeEach(() => {
  scene.realms.length = 0
  scene.start = async () => {}
  scene.construct = () => {}
  dom.window.media = {}
  dom.window.graphics.renderer = 'Mali-G78'
  dom.window.location.search = ''
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = null
  dom.document.body.removeChild(container)
  vi.restoreAllMocks()
})

describe('the page and the scene it starts', () => {
  it('passes the system setting for reduced motion on to the scene', async () => {
    dom.window.media = { '(prefers-reduced-motion: reduce)': true }
    await mount()
    expect(scene.realms).toHaveLength(1)
    expect(scene.realms[0]!.opts.reducedMotion).toBe(true)
  })

  it('passes full motion when the system asks for nothing else', async () => {
    await mount()
    expect(scene.realms[0]!.opts.reducedMotion).toBe(false)
  })

  it('turns the sound switch off when the scene says the sound stopped without a press', async () => {
    await mount()
    const button = soundSwitch()!
    await act(async () => dom.fire(button, 'click', container))
    expect(button.getAttribute('aria-pressed')).toBe('true')
    const realm = scene.realms[0]!
    realm.sound = false
    await act(async () => realm.opts.onSoundStopped!())
    expect(soundSwitch()!.getAttribute('aria-pressed')).toBe('false')
  })

  it('drops the scene for the still picture and the links when the device is too slow', async () => {
    await mount()
    expect(fallback()).toBe(false)
    const realm = scene.realms[0]!
    await act(async () => realm.opts.onTooSlow!())
    expect(fallback()).toBe(true)
    expect(soundSwitch()).toBe(null)
    expect(realm.dispose).toHaveBeenCalled()
  })

  it('shows the still picture and the links when the scene fails to start', async () => {
    scene.start = () => Promise.reject(new Error('no programs'))
    await mount()
    expect(fallback()).toBe(true)
    expect(soundSwitch()).toBe(null)
    expect(scene.realms[0]!.dispose).toHaveBeenCalled()
  })

  it('shows the still picture and the links when the scene cannot even be built', async () => {
    scene.construct = () => {
      throw new Error('software renderer')
    }
    await mount()
    expect(fallback()).toBe(true)
    expect(soundSwitch()).toBe(null)
  })
})

describe('a device without a graphics chip', () => {
  it.each(['Google SwiftShader', 'llvmpipe (LLVM 19.1.7, 256 bits)', 'Microsoft Basic Render Driver', null])('gets the still picture and the links at once, without the scene: %s', async (renderer) => {
    dom.window.graphics.renderer = renderer
    await mount()
    expect(fallback()).toBe(true)
    expect(scene.realms).toHaveLength(0)
  })

  it('still builds the scene when the address forces its settings', async () => {
    dom.window.graphics.renderer = 'Google SwiftShader'
    dom.window.location.search = '?tier=phone'
    await mount()
    expect(fallback()).toBe(false)
    expect(scene.realms).toHaveLength(1)
  })
})

describe('the M key on the page', () => {
  it('leaves the sound alone for a held M and for M with a modifier, and switches it for a plain M', async () => {
    await mount()
    const realm = scene.realms[0]!
    press('m', { repeat: true })
    press('m', { ctrlKey: true })
    press('m', { metaKey: true })
    press('m', { altKey: true })
    await act(async () => {})
    expect(realm.setSound).not.toHaveBeenCalled()
    expect(soundSwitch()!.getAttribute('aria-pressed')).toBe('false')
    await act(async () => press('m'))
    expect(realm.setSound).toHaveBeenCalledTimes(1)
    expect(realm.setSound).toHaveBeenLastCalledWith(true)
    expect(soundSwitch()!.getAttribute('aria-pressed')).toBe('true')
  })

  it('does not flicker the sound while M is held down', async () => {
    await mount()
    const realm = scene.realms[0]!
    await act(async () => press('m'))
    for (let i = 0; i < 5; i++) press('m', { repeat: true })
    await act(async () => {})
    expect(realm.setSound).toHaveBeenCalledTimes(1)
    expect(soundSwitch()!.getAttribute('aria-pressed')).toBe('true')
  })
})
