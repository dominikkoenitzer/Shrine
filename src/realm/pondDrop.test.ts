import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { Pond } from './pond'
import type { Frame } from './types'

// a renderer that only notes the drops the ripple simulation is drawn with
function simRenderer(pond: Pond) {
  const drops = (pond as unknown as { drops: THREE.Vector4[] }).drops
  const seen: number[][] = []
  const renderer = {
    autoClear: true,
    getRenderTarget: () => null,
    setRenderTarget: () => {},
    getClearAlpha: () => 1,
    getClearColor: (c: THREE.Color) => c,
    setClearColor: () => {},
    render: () => void seen.push(drops.map((d) => d.w)),
  } as unknown as THREE.WebGLRenderer
  return { renderer, seen }
}

// looking up into the sky, so the water is out of view and only the simulation runs
function skyCamera(): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100)
  camera.position.set(0, 500, 0)
  camera.lookAt(0, 600, 0)
  return camera
}

const frame = (camera: THREE.PerspectiveCamera, t: number): Frame => ({
  t,
  dt: 1 / 60,
  camera,
  pointer: null,
  progress: 0,
  motion: 1,
  sound: { knock: () => {}, bell: () => {} },
})

describe('a click on the water', () => {
  it('drops a ring that the next frame of the ripple simulation draws, once', () => {
    const pond = new Pond({ tier: 'phone' })
    const { renderer, seen } = simRenderer(pond)
    const camera = skyCamera()
    const scene = new THREE.Scene()
    // the click comes in between two frames, as a pointer event does
    pond.drop(-13, -2.6)
    pond.update(frame(camera, 0))
    pond.prerender(renderer, scene, camera)
    expect(seen.length).toBeGreaterThan(0)
    expect(seen[0]).toContain(0.03)
    // and it lands only once
    seen.length = 0
    pond.update(frame(camera, 1 / 60))
    pond.prerender(renderer, scene, camera)
    for (const ws of seen) expect(ws).not.toContain(0.03)
    pond.dispose()
  })
})
