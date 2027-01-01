import { describe, expect, it } from 'vitest'

// Vitest hands over an empty text for a .css import, so the file itself is read.
const fs = (await import(/* @vite-ignore */ 'node:fs' as string)) as { readFileSync(path: URL, encoding: 'utf8'): string }
const css = fs.readFileSync(new URL('./Sando.css', import.meta.url), 'utf8')

const rule = (selector: string) => css.split(`\n${selector} {`)[1]?.split('}')[0] ?? ''

describe('the links in a small window', () => {
  it('scroll into view on the still picture', () => {
    expect(rule('.sando-fallback')).toMatch(/overflow-y: auto/)
  })

  it('wrap in the corner instead of leaving the window', () => {
    expect(rule('.sando-menu nav')).toMatch(/flex-wrap: wrap/)
  })
})
