import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Petals } from './trees'
import type { Frame } from './types'

// a 2d canvas that draws nothing, for the petal texture
const fakeContext = new Proxy({} as Record<string, unknown>, {
  get: (_t, key) =>
    key === 'getImageData' ? () => ({ data: new Uint8ClampedArray(256 * 256 * 4) }) : key === 'createLinearGradient' ? () => ({ addColorStop() {} }) : () => {},
  set: () => true,
})

afterEach(() => vi.unstubAllGlobals())

describe('the cherry petals under reduced motion', () => {
  it('stay drawn when the view turns away and back', () => {
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => fakeContext }) })
    const petals = new Petals({ tier: 'phone' })
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500)
    const look = (x: number, z: number) => {
      camera.position.set(0, 2.3, 4)
      camera.lookAt(x, 2.3, z)
      camera.updateMatrixWorld()
    }
    const frame = (t: number): Frame => ({ t, dt: 1 / 60, camera, pointer: null, progress: 0, motion: 0, sound: { knock: () => {}, bell: () => {} } })
    // the path view, then turned round, then back: what left the view comes back somewhere
    look(0, -10)
    petals.update(frame(0))
    look(0, 20)
    petals.update(frame(1 / 60))
    look(0, -10)
    petals.update(frame(2 / 60))
    const m = new THREE.Matrix4()
    const p = new THREE.Vector3()
    const s = new THREE.Vector3()
    let hidden = 0
    for (let i = 0; i < petals.object.count; i++) {
      petals.object.getMatrixAt(i, m)
      // read by hand: decompose() calls a matrix of scale 0 one of scale 1
      p.setFromMatrixPosition(m)
      s.setFromMatrixScale(m)
      // a petal shrinks only right at the lens; anything else at scale 0 is gone
      if (s.x === 0 && p.distanceTo(camera.position) > 0.7) hidden++
    }
    expect(hidden).toBe(0)
    petals.dispose()
  })
})
