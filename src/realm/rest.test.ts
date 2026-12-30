import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A stand-in for the browser, the WebGL renderer and a clock, so the frame loop runs in node.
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
  const state = { renderers: [] as FakeRenderer[], resized: [] as (() => void)[] }
  class FakeRenderer {
    debug = { checkShaderErrors: false }
    shadowMap = { enabled: false, type: 0, autoUpdate: true, needsUpdate: false }
    capabilities = { getMaxAnisotropy: () => 16 }
    domElement = Object.assign(listeners(), { style: {} as Record<string, string>, remove: vi.fn() })
    dispose = vi.fn()
    forceContextLoss = vi.fn()
    setPixelRatio = vi.fn()
    // a canvas given a new size is cleared
    setSize = vi.fn()
    setRenderTarget = vi.fn()
    setClearColor = vi.fn()
    clear = vi.fn()
    constructor() {
      state.renderers.push(this)
    }
    getContext() {
      return { getExtension: () => null, readPixels: () => {}, RGBA: 0, UNSIGNED_BYTE: 0 }
    }
  }
  return { listeners, state, FakeRenderer }
})

vi.mock('three', async (importOriginal) => ({ ...(await importOriginal<typeof import('three')>()), WebGLRenderer: fake.FakeRenderer }))

let now = 0
let frames: FrameRequestCallback[] = []
let focused = true

beforeEach(() => {
  fake.state.renderers.length = 0
  fake.state.resized.length = 0
  now = 1000
  frames = []
  focused = true
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.stubGlobal('location', { search: '' })
  vi.stubGlobal('history', { state: null })
  vi.stubGlobal('window', Object.assign(fake.listeners(), { matchMedia: () => ({ matches: false }), innerWidth: 800, innerHeight: 600, devicePixelRatio: 1, setTimeout, clearTimeout }))
  vi.stubGlobal('document', Object.assign(fake.listeners(), { hidden: false, hasFocus: () => focused, documentElement: { dataset: { season: 'none' } } }))
  vi.stubGlobal('screen', { width: 1920, height: 1080 })
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => frames.push(fn))
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = []
  })
  vi.stubGlobal('ResizeObserver', class {
    constructor(fn: () => void) {
      fake.state.resized.push(fn)
    }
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

// a recording stand-in for the browser's audio: counts the drops (each a short oscillator) and the level changes
class FakeAudio {
  sampleRate = 8000
  destination = {}
  oscillators = 0
  steps = 0
  get currentTime() {
    return now / 1000
  }
  private param() {
    return { value: 0, setTargetAtTime: () => void this.steps++, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} }
  }
  private node<T extends object>(extra: T) {
    return { connect: (next: unknown) => next, ...extra }
  }
  windSteps() {
    return this.steps
  }
  createGain() {
    return this.node({ gain: this.param() })
  }
  createBiquadFilter() {
    return this.node({ type: '', frequency: this.param(), Q: this.param() })
  }
  createStereoPanner() {
    return this.node({ pan: this.param() })
  }
  createOscillator() {
    this.oscillators++
    return this.node({ frequency: this.param(), start() {}, stop() {} })
  }
  createBufferSource() {
    return this.node({ buffer: null, loop: false, playbackRate: this.param(), start() {} })
  }
  createBuffer(_channels: number, length: number, rate: number) {
    return { duration: length / rate, getChannelData: () => new Float32Array(length) }
  }
  resume() {
    return Promise.resolve()
  }
  suspend() {
    return Promise.resolve()
  }
  close() {
    return Promise.resolve()
  }
}

// the screen's refreshes, at 60 a second, for so many seconds
function run(seconds: number): void {
  for (let i = 0; i < seconds * 60; i++) {
    now += 1000 / 60
    const due = frames
    frames = []
    for (const fn of due) fn(now)
  }
}

// a garden built and showing, its frames counted
async function garden() {
  const { Realm } = await import('./realm')
  const box = { appendChild: vi.fn(), clientWidth: 800, clientHeight: 600 }
  const realm = new Realm(box as unknown as HTMLElement, { tier: 'high', reducedMotion: false })
  const [renderer] = fake.state.renderers
  const drawn = vi.fn()
  ;(realm as unknown as { pipeline: { render(): void } }).pipeline.render = drawn
  Object.assign(realm, { ready: true, readyAt: now, windowStart: now, lastInput: now })
  frames.push((realm as unknown as { tick: FrameRequestCallback }).tick)
  return { realm, renderer: renderer!, box, drawn }
}

describe('a garden left alone in a window without focus', () => {
  it('rests, and draws once again when the window is resized from elsewhere', async () => {
    const { realm, renderer, box, drawn } = await garden()
    focused = false
    run(61)
    const resting = drawn.mock.calls.length
    run(2)
    expect(drawn).toHaveBeenCalledTimes(resting)

    box.clientWidth = 1000
    fake.state.resized[0]!()
    expect(renderer.setSize).toHaveBeenLastCalledWith(1000, 600, false)
    run(1)
    // the new canvas holds the garden again, and the loop goes back to rest
    expect(drawn).toHaveBeenCalledTimes(resting + 1)
    run(5)
    expect(drawn).toHaveBeenCalledTimes(resting + 1)

    // snapped twice in one frame, then once more a while later
    box.clientWidth = 700
    fake.state.resized[0]!()
    box.clientHeight = 500
    fake.state.resized[0]!()
    run(1)
    expect(drawn).toHaveBeenCalledTimes(resting + 2)
    run(3)
    box.clientWidth = 900
    fake.state.resized[0]!()
    run(3)
    expect(drawn).toHaveBeenCalledTimes(resting + 3)
    realm.dispose()
  })

  it('draws once again when the GPU comes back, then rests', async () => {
    const { realm, renderer, drawn } = await garden()
    focused = false
    run(61)
    const resting = drawn.mock.calls.length
    renderer.domElement.dispatch('webglcontextlost')
    run(1)
    renderer.domElement.dispatch('webglcontextrestored')
    run(1)
    expect(drawn).toHaveBeenCalledTimes(resting + 1)
    run(5)
    expect(drawn).toHaveBeenCalledTimes(resting + 1)
    realm.dispose()
  })

  it('draws once when the tab shows again after the GPU came back while it was hidden', async () => {
    const { realm, renderer, drawn } = await garden()
    const doc = document as unknown as { hidden: boolean; dispatch(type: string): void }
    focused = false
    run(61)
    const resting = drawn.mock.calls.length
    doc.hidden = true
    doc.dispatch('visibilitychange')
    renderer.domElement.dispatch('webglcontextlost')
    renderer.domElement.dispatch('webglcontextrestored')
    run(1)
    expect(drawn).toHaveBeenCalledTimes(resting)
    doc.hidden = false
    doc.dispatch('visibilitychange')
    run(2)
    expect(drawn).toHaveBeenCalledTimes(resting + 1)
    realm.dispose()
  })

  it('keeps the water and the wind going with sound on, and still draws nothing', async () => {
    const { realm, drawn } = await garden()
    const audio = new FakeAudio()
    ;(window as unknown as { AudioContext: unknown }).AudioContext = function () {
      return audio
    }
    realm.setSound(true)
    focused = false
    run(61)
    const resting = drawn.mock.calls.length
    const drops = audio.oscillators
    const steered = audio.windSteps()
    run(20)
    // drops keep falling and the wind keeps moving, as on a window in front
    expect(audio.oscillators).toBeGreaterThan(drops + 2)
    expect(audio.windSteps()).toBeGreaterThan(steered + 100)
    expect(drawn).toHaveBeenCalledTimes(resting)
    realm.dispose()
  })

  it('keeps drawing while the window has focus', async () => {
    const { realm, drawn } = await garden()
    run(61)
    const before = drawn.mock.calls.length
    run(1)
    expect(drawn.mock.calls.length).toBeGreaterThan(before + 20)
    realm.dispose()
  })
})
