// Lighthouse budgets for the built site, served with Vercel's headers (test/e2e/serve.mjs).
// LHCI_FORM=desktop measures the desktop form; anything else the phone form.
// A runner without a graphics chip gets the still page (the garden refuses a software renderer), so these numbers
// hold the page, its pictures and its scripts to account; the garden's own frame costs are measured on real
// devices, not here.
//
// The phone form is measured with the network and processor really slowed down, since that is the time a visitor
// waits. Lighthouse's calculated phone (LHCI_TIMING=calculated) counts pictures the text does not wait for, so its
// numbers are printed beside the measured ones and fail nothing.
//
// The phone's text has 2.1 s, the median of seven runs. It measures 2.0 s, single runs 1.98 to 2.03 s, and nearly all
// of that is React on its way over the slow network, so a budget of 2.0 s would go red and green by chance.
const desktop = process.env.LHCI_FORM === 'desktop'
const calculated = process.env.LHCI_TIMING === 'calculated'
const level = calculated ? 'warn' : 'error'

module.exports = {
  ci: {
    collect: {
      startServerCommand: 'node test/e2e/serve.mjs',
      startServerReadyPattern: 'listening',
      url: ['http://127.0.0.1:4620/?season=none'],
      numberOfRuns: 7,
      settings: {
        ...(desktop ? { preset: 'desktop' } : calculated ? {} : { throttlingMethod: 'devtools' }),
        chromeFlags: '--headless=new --no-sandbox',
      },
    },
    assert: {
      assertions: {
        'categories:performance': [level, { minScore: desktop ? 0.95 : 0.9 }],
        'categories:accessibility': [level, { minScore: 1 }],
        'categories:best-practices': [level, { minScore: 1 }],
        'largest-contentful-paint': [level, { maxNumericValue: desktop ? 2000 : 2100, aggregationMethod: 'median' }],
        'cumulative-layout-shift': [level, { maxNumericValue: 0.05 }],
      },
    },
    upload: { target: 'filesystem', outputDir: `.lighthouseci/${calculated ? 'calculated' : 'measured'}` },
  },
}
