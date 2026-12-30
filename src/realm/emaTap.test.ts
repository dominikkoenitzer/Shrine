import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { EmaRack } from './ema'

afterEach(() => vi.unstubAllGlobals())

describe('a touch tap beside the plaques', () => {
  it('turns the tapped plaque back, so the next tap on it turns it again instead of doing nothing visible', () => {
    vi.stubGlobal('window', { open: vi.fn() })
    const plaque = { link: { name: 'Portfolio', href: 'https://example.invalid/' }, pivot: new THREE.Object3D() }
    const rack = Object.create(EmaRack.prototype) as EmaRack
    const hits = [plaque, null, plaque]
    Object.assign(rack, { plaques: [plaque], kicks: [], armed: null, hovered: null, focused: null, planeX: () => null, localX: () => 0, pick: () => hits.shift() ?? null })
    const inner = rack as unknown as { hovered: unknown; armed: unknown }
    const ray = new THREE.Ray()
    rack.tap(ray, true)
    expect(inner.hovered).toBe(plaque)
    rack.tap(ray, true)
    // a plaque that faces the visitor is one a tap opens
    expect(inner.armed).toBeNull()
    expect(inner.hovered).toBeNull()
    rack.tap(ray, true)
    expect(inner.hovered).toBe(plaque)
  })
})

describe('a touch tap on another plaque while one is turned', () => {
  it('turns the new one and opens nothing', () => {
    const open = vi.fn()
    vi.stubGlobal('window', { open })
    const a = { link: { name: 'Portfolio', href: 'https://example.invalid/a' }, pivot: new THREE.Object3D() }
    const b = { link: { name: 'GitHub', href: 'https://example.invalid/b' }, pivot: new THREE.Object3D() }
    const rack = Object.create(EmaRack.prototype) as EmaRack
    const hits = [a, b, b]
    Object.assign(rack, { plaques: [a, b], kicks: [], armed: null, hovered: null, focused: null, planeX: () => null, localX: () => 0, pick: () => hits.shift() ?? null })
    const ray = new THREE.Ray()
    rack.tap(ray, true)
    rack.tap(ray, true)
    expect(open).not.toHaveBeenCalled()
    rack.tap(ray, true)
    expect(open).toHaveBeenCalledWith('https://example.invalid/b', '_blank', 'noopener,noreferrer')
  })
})

describe('a plaque that has opened its link by touch', () => {
  it('does not stay facing the visitor unarmed, so the next tap after coming back does what it shows', () => {
    const open = vi.fn()
    vi.stubGlobal('window', { open })
    const plaque = { link: { name: 'Portfolio', href: 'https://example.invalid/' }, pivot: new THREE.Object3D() }
    const rack = Object.create(EmaRack.prototype) as EmaRack
    Object.assign(rack, { plaques: [plaque], kicks: [], armed: null, hovered: null, focused: null, planeX: () => null, localX: () => 0, pick: () => plaque })
    const inner = rack as unknown as { hovered: unknown; armed: unknown }
    const ray = new THREE.Ray()
    rack.tap(ray, true)
    rack.tap(ray, true)
    expect(open).toHaveBeenCalledOnce()
    // a plaque that faces the visitor is one a tap opens
    expect(inner.hovered === plaque && inner.armed !== plaque).toBe(false)
    // back from the new tab: the first tap turns it again, the second opens it again
    rack.tap(ray, true)
    expect(open).toHaveBeenCalledOnce()
    expect(inner.hovered).toBe(plaque)
    rack.tap(ray, true)
    expect(open).toHaveBeenCalledTimes(2)
  })

  it('leaves a mouse click as it was: the plaque under the pointer opens at once, every time', () => {
    const open = vi.fn()
    vi.stubGlobal('window', { open })
    const plaque = { link: { name: 'Portfolio', href: 'https://example.invalid/' }, pivot: new THREE.Object3D() }
    const rack = Object.create(EmaRack.prototype) as EmaRack
    Object.assign(rack, { plaques: [plaque], kicks: [], armed: null, hovered: plaque, focused: null, planeX: () => null, localX: () => 0, pick: () => plaque })
    const ray = new THREE.Ray()
    rack.tap(ray, false)
    rack.tap(ray, false)
    expect(open).toHaveBeenCalledTimes(2)
    expect((rack as unknown as { hovered: unknown }).hovered).toBe(plaque)
  })
})
