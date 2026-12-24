import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'

// the scanned sets never load in node: plain textures stand in
vi.mock('./assets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./assets')>()),
  loadPbr: async () => ({ map: new THREE.Texture(), normalMap: new THREE.Texture(), arm: new THREE.Texture() }),
}))

// the layer the cloud depth copy draws (skyscape.ts DEPTH_LAYER)
const CLOUD_DEPTH = 29

describe('the island ground and rock', () => {
  it('are in the cloud depth copy, so the clouds stop at the rock instead of running through it', async () => {
    const { Terrain } = await import('./terrain')
    const terrain = await Terrain.create('phone')
    const meshes = terrain.object.children.filter((o): o is THREE.Mesh => (o as THREE.Mesh).isMesh)
    expect(meshes.map((m) => m.name).sort()).toEqual(['ground', 'underside'])
    // their materials carry their own onBeforeCompile, which the skyscape's tagging passes over
    for (const m of meshes) expect(m.layers.isEnabled(CLOUD_DEPTH), m.name).toBe(true)
    terrain.dispose()
  })
})
