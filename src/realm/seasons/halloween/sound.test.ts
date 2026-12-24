import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { sound } from './sound'
import { announceFlash } from './state'

// a stand-in for Web Audio that notes what each gain is scheduled to do
type Call = { kind: 'set' | 'linear' | 'exp' | 'target'; time: number }
function param() {
  const calls: Call[] = []
  return {
    value: 0,
    calls,
    setValueAtTime: (_v: number, time: number) => void calls.push({ kind: 'set', time }),
    linearRampToValueAtTime: (_v: number, time: number) => void calls.push({ kind: 'linear', time }),
    exponentialRampToValueAtTime: (_v: number, time: number) => void calls.push({ kind: 'exp', time }),
    setTargetAtTime: (_v: number, time: number) => void calls.push({ kind: 'target', time }),
  }
}
function node() {
  return {
    connect: <T>(next: T) => next,
    gain: param(),
    frequency: param(),
    Q: param(),
    pan: param(),
    playbackRate: param(),
    type: '',
    buffer: null as unknown,
    loop: false,
    start: () => {},
    stop: () => {},
  }
}

afterEach(() => {
  sound.dispose()
  vi.restoreAllMocks()
})

describe('a plain roll of thunder', () => {
  it('starts to die away only after its last surge, so it fades instead of holding and cutting off', () => {
    const gains: ReturnType<typeof node>[] = []
    const buffer = (seconds: number) => ({ duration: seconds, getChannelData: () => new Float32Array(Math.ceil(seconds * 100)) })
    const ctx = {
      state: 'running',
      currentTime: 10,
      sampleRate: 100,
      createBuffer: (_ch: number, length: number, rate: number) => buffer(length / rate),
      createGain: () => {
        const n = node()
        gains.push(n)
        return n
      },
      createBiquadFilter: node,
      createBufferSource: node,
      createStereoPanner: node,
      createOscillator: node,
    }
    sound.build(ctx as unknown as AudioContext, node() as unknown as AudioNode, { pink: buffer(10), white: buffer(10) } as unknown as { pink: AudioBuffer; white: AudioBuffer })
    gains.length = 0
    // delay, length 5 s, rate, pan, then both surges as late as they come, then the offset
    const random = vi.spyOn(Math, 'random')
    for (const r of [0, 0, 0, 0, 1, 1, 0]) random.mockReturnValueOnce(r)
    announceFlash(0.5, new THREE.Vector3(0, 0, -1), false)
    const calls = gains[0]!.gain.calls
    const lastRamp = Math.max(...calls.filter((c) => c.kind === 'linear').map((c) => c.time))
    const fade = calls.find((c) => c.kind === 'target')!
    expect(fade.time).toBeGreaterThanOrEqual(lastRamp)
  })
})
