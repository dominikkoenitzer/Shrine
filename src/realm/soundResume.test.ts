import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pressSound } from './soundSwitch'

// A stand-in for the browser, the WebGL renderer and Web Audio, so the realm runs in node.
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

const param = () => ({ value: 0, setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn(), setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() })
const node = (): Record<string, unknown> => {
  const n: Record<string, unknown> = { gain: param(), frequency: param(), Q: param(), pan: param(), playbackRate: param(), start: vi.fn(), stop: vi.fn() }
  n.connect = (to: unknown) => to
  return n
}

// An audio context as a browser keeps it: running only when the browser lets it
// start; a start outside a press may be refused, and the system may stop it.
class FakeAudioContext {
  static last: FakeAudioContext
  // whether a start is allowed now, as inside a press
  static allowed = true
  // a start that settles only when the test says so
  static held: (() => void)[] = []
  static holding = false
  state: 'suspended' | 'running' | 'interrupted' | 'closed' = 'suspended'
  sampleRate = 8000
  currentTime = 0
  destination = node()
  master: Record<string, unknown> | null = null
  private events = fake.listeners()
  addEventListener = this.events.addEventListener
  removeEventListener = this.events.removeEventListener
  resume = vi.fn(() => {
    const go = (resolve: () => void, reject: (e: Error) => void) => {
      if (this.state === 'closed') return reject(new Error('InvalidStateError'))
      if (!FakeAudioContext.allowed) return reject(new Error('NotAllowedError'))
      this.set('running')
      resolve()
    }
    return new Promise<void>((resolve, reject) => {
      if (FakeAudioContext.holding) FakeAudioContext.held.push(() => go(resolve, reject))
      else go(resolve, reject)
    })
  })
  suspend = vi.fn(async () => {
    this.set('suspended')
  })
  close = vi.fn(async () => {
    this.set('closed')
  })
  constructor() {
    FakeAudioContext.last = this
  }
  set(state: FakeAudioContext['state']) {
    if (this.state === state) return
    this.state = state
    this.events.dispatch('statechange')
  }
  createGain() {
    const g = node()
    // the first gain the sound makes is its master
    this.master ??= g
    return g
  }
  createBiquadFilter = node
  createBufferSource = node
  createOscillator = node
  createStereoPanner = node
  createBuffer(_channels: number, length: number) {
    return { duration: length / this.sampleRate, getChannelData: () => new Float32Array(length) }
  }
}

beforeEach(() => {
  FakeAudioContext.allowed = true
  FakeAudioContext.holding = false
  FakeAudioContext.held = []
  vi.stubGlobal('location', { search: '' })
  vi.stubGlobal('history', { state: null })
  vi.stubGlobal('window', Object.assign(fake.listeners(), { matchMedia: () => ({ matches: false }), innerWidth: 800, innerHeight: 600, devicePixelRatio: 1, setTimeout, clearTimeout, AudioContext: FakeAudioContext }))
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
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))
// a stop by the system counts once it has lasted a moment
const lasted = () => new Promise((resolve) => setTimeout(resolve, 1600))

// the page's switch: it reads what the presses returned, and off when the garden says the sound stopped
async function garden() {
  const { Realm } = await import('./realm')
  const page = { sound: false }
  const stopped = vi.fn(() => {
    page.sound = false
  })
  const realm = new Realm(container(), { tier: 'high', reducedMotion: false, onSoundStopped: stopped })
  const press = async () => {
    FakeAudioContext.allowed = true
    page.sound = pressSound(realm)
    await settled()
  }
  const doc = document as unknown as { hidden: boolean; dispatch(type: string): void }
  const hide = (hidden: boolean) => {
    doc.hidden = hidden
    doc.dispatch('visibilitychange')
  }
  return { realm, page, stopped, press, hide }
}

const master = () => FakeAudioContext.last.master as { gain: { setTargetAtTime: { mock: { lastCall?: unknown[] } } } }

describe('the sound switch when the browser will not play', () => {
  it('reads off when the tab comes back and the browser refuses to start the sound again', async () => {
    const { realm, page, stopped, press, hide } = await garden()
    await press()
    expect(page.sound).toBe(true)
    expect(FakeAudioContext.last.state).toBe('running')

    hide(true)
    // the phone stops the audio in the background; outside a press it may not start it again
    FakeAudioContext.last.set('suspended')
    FakeAudioContext.allowed = false
    hide(false)
    await settled()

    expect(FakeAudioContext.last.state).toBe('suspended')
    expect(realm.sound).toBe(false)
    expect(stopped).toHaveBeenCalledOnce()
    expect(page.sound).toBe(false)

    // one press, and the sound plays as the switch then shows
    await press()
    expect(page.sound).toBe(true)
    expect(realm.sound).toBe(true)
    expect(FakeAudioContext.last.state).toBe('running')
    realm.dispose()
  })

  it('reads off when the system interrupts the sound, and stays silent if it gives it back', async () => {
    const { realm, page, stopped, press } = await garden()
    await press()
    // a call comes in
    FakeAudioContext.last.set('interrupted')
    await lasted()
    expect(realm.sound).toBe(false)
    expect(stopped).toHaveBeenCalledOnce()
    expect(page.sound).toBe(false)
    // faded out, so the sound does not come back under a switch that reads off
    expect(master().gain.setTargetAtTime.mock.lastCall?.[0]).toBe(0)
    // the call ends and the system starts the context again by itself
    FakeAudioContext.last.set('running')
    await lasted()
    expect(realm.sound).toBe(false)
    expect(master().gain.setTargetAtTime.mock.lastCall?.[0]).toBe(0)
    expect(stopped).toHaveBeenCalledOnce()

    await press()
    expect(page.sound).toBe(true)
    expect(FakeAudioContext.last.state).toBe('running')
    expect(master().gain.setTargetAtTime.mock.lastCall?.[0]).toBe(1)
    realm.dispose()
  })

  it('keeps the switch on when the tab comes back and the sound starts again', async () => {
    const { realm, page, stopped, press, hide } = await garden()
    await press()
    hide(true)
    FakeAudioContext.last.set('suspended')
    hide(false)
    await settled()
    expect(realm.sound).toBe(true)
    expect(page.sound).toBe(true)
    expect(FakeAudioContext.last.state).toBe('running')
    expect(stopped).not.toHaveBeenCalled()
    realm.dispose()
  })

  it('brings the sound back when the system stops it just before the page is hidden', async () => {
    const { realm, page, stopped, press, hide } = await garden()
    await press()
    FakeAudioContext.last.set('interrupted')
    await settled()
    hide(true)
    await lasted()
    hide(false)
    await settled()
    expect(FakeAudioContext.last.state).toBe('running')
    expect(realm.sound).toBe(true)
    expect(page.sound).toBe(true)
    expect(stopped).not.toHaveBeenCalled()
    realm.dispose()
  })

  it('stays on when the system gives the sound back at once', async () => {
    const { realm, page, stopped, press } = await garden()
    await press()
    FakeAudioContext.last.set('interrupted')
    await settled()
    FakeAudioContext.last.set('running')
    await lasted()
    expect(realm.sound).toBe(true)
    expect(page.sound).toBe(true)
    expect(stopped).not.toHaveBeenCalled()
    realm.dispose()
  })

  it('says nothing when the sound sleeps after being turned off', async () => {
    const { realm, stopped, press } = await garden()
    await press()
    await press()
    expect(realm.sound).toBe(false)
    FakeAudioContext.last.set('suspended')
    await lasted()
    expect(stopped).not.toHaveBeenCalled()
    realm.dispose()
    await settled()
    expect(stopped).not.toHaveBeenCalled()
  })

  it('stays on when the sleep of an earlier off lands while a press starts the sound', async () => {
    const { realm, page, stopped, press } = await garden()
    await press()
    await press()
    // the next start takes a moment, and the earlier sleep lands meanwhile
    FakeAudioContext.holding = true
    await press()
    FakeAudioContext.last.set('suspended')
    await lasted()
    expect(realm.sound).toBe(true)
    for (const go of FakeAudioContext.held.splice(0)) go()
    await settled()
    expect(realm.sound).toBe(true)
    expect(page.sound).toBe(true)
    expect(FakeAudioContext.last.state).toBe('running')
    expect(stopped).not.toHaveBeenCalled()
    realm.dispose()
  })

  it('reads off only once when the browser refuses twice', async () => {
    const { realm, page, stopped, press, hide } = await garden()
    await press()
    for (let i = 0; i < 2; i++) {
      hide(true)
      FakeAudioContext.last.set('suspended')
      FakeAudioContext.allowed = false
      hide(false)
      await settled()
    }
    expect(stopped).toHaveBeenCalledOnce()
    expect(page.sound).toBe(false)
    await press()
    expect(page.sound).toBe(true)
    realm.dispose()
  })
})
