// One press of the sound switch, returning what it reads after; with no garden yet it stays off, as audio starts only inside a press.
export function pressSound(realm: { sound: boolean; setSound(on: boolean): void } | null): boolean {
  if (!realm) return false
  const next = !realm.sound
  realm.setSound(next)
  return next
}

// The M key by the letter it types; on a layout without Latin letters, the key where M sits on a Latin one.
export function isSoundKey(e: Pick<KeyboardEvent, 'key' | 'code' | 'repeat' | 'ctrlKey' | 'metaKey' | 'altKey'>): boolean {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return false
  if (e.key.toLowerCase() === 'm') return true
  return e.code === 'KeyM' && /^\p{L}$/u.test(e.key) && !/\p{Script=Latin}|\p{Script=Common}/u.test(e.key)
}
