import { describe, expect, it } from 'vitest'

import html from '../index.html?raw'
import notFound from '../public/404.html?raw'
import llms from '../public/llms.txt?raw'
import { LINKS } from './links'

const hrefs = (text: string, pattern: RegExp): string[] => [...text.matchAll(pattern)].map((m) => m[1])

describe('the copies of the links', () => {
  const expected = LINKS.map((link) => link.href)

  it('match in the noscript list of index.html', () => {
    const noscript = /<noscript>([\s\S]*?)<\/noscript>/.exec(html)?.[1] ?? ''
    expect(hrefs(noscript, /<a href="([^"]+)"/g)).toEqual(expected)
  })

  it('match in public/404.html', () => {
    expect(hrefs(notFound, /<a href="(https:[^"]+)"/g)).toEqual(expected)
  })

  it('match in public/llms.txt', () => {
    const section = /## Where this points\n([\s\S]*?)\n##/.exec(llms)?.[1] ?? ''
    expect(hrefs(section, /^- \[[^\]]+\]\(([^)]+)\)/gm)).toEqual(expected)
  })

  it("match in the Portfolio's llms.txt link in public/llms.txt", () => {
    const portfolio = LINKS.find((link) => link.name === 'Portfolio')?.href
    expect(hrefs(llms, /\(([^)]+)\/llms\.txt\)/g)).toEqual([portfolio])
  })
})
