import { describe, expect, it } from 'vitest'

import { isSoundKey, pressSound } from './soundSwitch'

const garden = () => ({
  sound: false,
  setSound(on: boolean) {
    this.sound = on
  },
})

describe('sound switch', () => {
  it('stays off while there is no garden to play it', () => {
    expect(pressSound(null)).toBe(false)
  })

  it('turns the garden sound on and off and reads what it set', () => {
    const realm = garden()
    expect(pressSound(realm)).toBe(true)
    expect(realm.sound).toBe(true)
    expect(pressSound(realm)).toBe(false)
    expect(realm.sound).toBe(false)
  })

  it('starts from the garden as it is, not from an earlier press', () => {
    expect(pressSound(null)).toBe(false)
    const realm = garden()
    expect(pressSound(realm)).toBe(true)
    expect(realm.sound).toBe(true)
  })
})

// a key press as the browser reports it: the letter it types and the key it sits on
const press = (key: string, code: string, more: Partial<KeyboardEvent> = {}) => ({ key, code, repeat: false, ctrlKey: false, metaKey: false, altKey: false, ...more })

describe('the M key', () => {
  it('switches on a Latin layout, wherever M sits', () => {
    expect(isSoundKey(press('m', 'KeyM'))).toBe(true)
    expect(isSoundKey(press('M', 'KeyM', { shiftKey: true }))).toBe(true)
    // AZERTY: M is on the key right of L
    expect(isSoundKey(press('m', 'Semicolon'))).toBe(true)
    expect(isSoundKey(press(',', 'KeyM'))).toBe(false)
  })

  it('switches on a layout without Latin letters, on the key where M sits', () => {
    // Russian, Ukrainian, Greek, Hebrew, Arabic, Korean
    for (const key of ['ь', 'Ь', 'μ', 'Μ', 'צ', 'ة', 'ㅡ']) expect(isSoundKey(press(key, 'KeyM')), key).toBe(true)
  })

  it('leaves other keys alone', () => {
    // a Latin letter there means M is elsewhere on that layout
    expect(isSoundKey(press('ö', 'KeyM'))).toBe(false)
    // AltGr+M on a German layout, where Linux does not set altKey
    expect(isSoundKey(press('µ', 'KeyM'))).toBe(false)
    expect(isSoundKey(press('ь', 'KeyN'))).toBe(false)
    expect(isSoundKey(press('Process', 'KeyM'))).toBe(false)
    expect(isSoundKey(press('n', 'KeyN'))).toBe(false)
  })

  it('leaves held keys and shortcuts alone', () => {
    for (const key of ['m', 'ь']) {
      expect(isSoundKey(press(key, 'KeyM', { repeat: true })), key).toBe(false)
      expect(isSoundKey(press(key, 'KeyM', { ctrlKey: true })), key).toBe(false)
      expect(isSoundKey(press(key, 'KeyM', { metaKey: true })), key).toBe(false)
      expect(isSoundKey(press(key, 'KeyM', { altKey: true })), key).toBe(false)
    }
  })
})
