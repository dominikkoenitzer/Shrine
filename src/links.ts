// Every address the page links to, in the order the plaques hang on the rack.
// index.html, public/404.html and public/llms.txt repeat them; links.test.ts keeps them in step.

export interface Link {
  name: string
  href: string
}

export const LINKS: readonly Link[] = [
  { name: 'Portfolio', href: 'https://portfolio-izanagi.vercel.app' },
  { name: 'GitHub', href: 'https://github.com/dominikkoenitzer' },
  { name: 'Senbon', href: 'https://senbon.vercel.app/' },
]
