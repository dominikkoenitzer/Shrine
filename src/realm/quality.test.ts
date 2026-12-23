import { describe, expect, it } from 'vitest'

import {
  FIRST_BACKOFF,
  GOOD_TO_STEP_UP,
  MAX_BACKOFF,
  MIN_SCALE,
  PIXEL_SHARE,
  STEP,
  initialScale,
  initialScaleState,
  percentile,
  snapScale,
  stepScale,
  type ScaleState,
  type Window,
} from './quality'

const BUDGET = 1000 / 60
const run = (state: ScaleState, w: Window, windows: number): ScaleState => {
  let s = state
  for (let i = 0; i < windows; i++) s = stepScale(s, w)
  return s
}
const gaps = (p75: number): Window => ({ p75, budget: BUDGET, timed: false })
const gpu = (p75: number): Window => ({ p75, budget: BUDGET, timed: true })

describe('scales', () => {
  it('snaps to 10% steps between half and full resolution', () => {
    expect(snapScale(1.4)).toBe(1)
    expect(snapScale(1)).toBe(1)
    expect(snapScale(0.95)).toBeCloseTo(STEP)
    expect(snapScale(STEP)).toBeCloseTo(STEP)
    expect(snapScale(STEP * STEP)).toBeCloseTo(STEP * STEP)
    expect(snapScale(0.01)).toBeCloseTo(MIN_SCALE)
    expect(MIN_SCALE).toBeGreaterThan(0.5)
  })

  it('starts at full resolution when the measured frame fits', () => {
    expect(initialScale(6, BUDGET)).toBe(1)
    expect(initialScale(14, BUDGET)).toBe(1)
    expect(initialScale(0, BUDGET)).toBe(1)
  })

  it('starts lower in proportion to the measured cost', () => {
    // four times the budget: half the side
    expect(initialScale(BUDGET * 4, BUDGET)).toBeCloseTo(snapScale(Math.sqrt(0.9 / 4)))
    expect(initialScale(BUDGET * 100, BUDGET)).toBeCloseTo(MIN_SCALE)
    // half again over the budget: the side of 0.9 / 1.5 of the area
    expect(initialScale(BUDGET * 1.5, BUDGET)).toBeCloseTo(STEP ** 3)
  })

  it('takes percentiles of unsorted frames', () => {
    expect(percentile([5, 1, 4, 2, 3], 0.75)).toBe(4)
    expect(percentile([], 0.75)).toBe(0)
    expect(percentile([9, 100, 12, 10], 0.75)).toBe(100)
  })
})

describe('a fast device', () => {
  it('stays at full resolution for good', () => {
    const s = run(initialScaleState(1), gaps(BUDGET), 100)
    expect(s.scale).toBe(1)
  })

  it('comes back to full resolution after one slow window as after any step down', () => {
    let s = run(initialScaleState(1), gaps(BUDGET), 1 + GOOD_TO_STEP_UP)
    s = run(s, gaps(BUDGET * 1.4), 1)
    expect(s.scale).toBeCloseTo(STEP)
    expect(s.wait).toBe(0)
    s = run(s, gaps(BUDGET), 1 + GOOD_TO_STEP_UP)
    expect(s.scale).toBe(1)
  })

  it('ignores the first window after a change', () => {
    const s = stepScale(initialScaleState(1), gaps(BUDGET * 3))
    expect(s.scale).toBe(1)
  })
})

describe('stepping down', () => {
  it('steps one 10% step per slow window when only frame gaps are known', () => {
    let s = run(initialScaleState(1), gaps(BUDGET * 1.5), 2)
    expect(s.scale).toBeCloseTo(STEP)
    s = run(s, gaps(BUDGET * 1.5), 2)
    expect(s.scale).toBeCloseTo(STEP * STEP)
  })

  it('jumps straight to the right scale when the GPU time is known', () => {
    const s = run(initialScaleState(1), gpu(BUDGET * 2), 2)
    expect(s.scale).toBeCloseTo(snapScale(Math.sqrt(0.85 / 2)))
  })

  it('steps twice when the frames take more than twice the budget', () => {
    const s = run(initialScaleState(1), gaps(BUDGET * 2.5), 2)
    expect(s.scale).toBeCloseTo(STEP * STEP)
  })

  it('never goes below the lowest scale', () => {
    const s = run(initialScaleState(1), gaps(BUDGET * 10), 40)
    expect(s.scale).toBeCloseTo(MIN_SCALE)
  })

  it('treats a frame just over the budget as noise, not as slow', () => {
    const s = run(initialScaleState(1), gaps(BUDGET * 1.05), 20)
    expect(s.scale).toBe(1)
  })
})

describe('stepping up', () => {
  it('climbs back with GPU room, one step per few windows', () => {
    let s = initialScaleState(STEP ** 3)
    s = run(s, gpu(BUDGET * 0.3), 1 + GOOD_TO_STEP_UP)
    expect(s.scale).toBeCloseTo(STEP ** 2)
    s = run(s, gpu(BUDGET * 0.3), 30)
    expect(s.scale).toBe(1)
  })

  it('does not climb when the GPU has no room for the next step', () => {
    const s = run(initialScaleState(STEP), gpu(BUDGET * 0.8), 30)
    expect(s.scale).toBeCloseTo(STEP)
  })

  it('climbs when only part of the cost grows with the pixels', () => {
    // 0.72 of the budget: about 0.85 of it one step up with a quarter fixed
    const s = run(initialScaleState(STEP), gpu(BUDGET * 0.72), 1 + GOOD_TO_STEP_UP)
    expect(s.scale).toBe(1)
  })

  it('backs off after a step up the GPU time proves wrong', () => {
    let s = run(initialScaleState(STEP), gpu(BUDGET * 0.72), 1 + GOOD_TO_STEP_UP)
    s = run(s, gpu(BUDGET * 1.3), 2)
    expect(s.scale).toBeLessThan(1)
    expect(s.failedAt).toBe(1)
    expect(s.wait).toBe(FIRST_BACKOFF)
  })

  it('without a timer, tries a step up and backs off when it fails', () => {
    let s = initialScaleState(STEP)
    s = run(s, gaps(BUDGET), 1 + GOOD_TO_STEP_UP)
    expect(s.scale).toBe(1)
    // too slow at full: back down, and full is off limits for a while
    s = run(s, gaps(BUDGET * 1.4), 2)
    expect(s.scale).toBeCloseTo(STEP)
    expect(s.wait).toBe(FIRST_BACKOFF)
    s = run(s, gaps(BUDGET), 1 + GOOD_TO_STEP_UP)
    expect(s.scale).toBeCloseTo(STEP)
  })

  it('waits twice as long after each failed try, so it never flickers', () => {
    let s = initialScaleState(STEP)
    const tries: number[] = []
    for (let w = 0; w < 400; w++) {
      const before = s.scale
      // full resolution is too slow on this device, 0.9 is fine
      s = stepScale(s, gaps(s.scale >= 1 ? BUDGET * 1.4 : BUDGET))
      if (s.scale > before) tries.push(w)
    }
    const gapsBetween = tries.slice(1).map((t, i) => t - tries[i]!)
    for (let i = 1; i < gapsBetween.length; i++) expect(gapsBetween[i]!).toBeGreaterThanOrEqual(gapsBetween[i - 1]!)
    expect(tries.length).toBeGreaterThan(2)
    expect(tries.length).toBeLessThan(10)
  })

  it('never waits longer than the longest backoff', () => {
    let s = initialScaleState(STEP)
    for (let w = 0; w < 2000; w++) s = stepScale(s, gaps(s.scale >= 1 ? BUDGET * 1.4 : BUDGET))
    expect(s.backoff).toBe(MAX_BACKOFF)
    expect(s.wait).toBeLessThanOrEqual(MAX_BACKOFF)
  })

  it('counts only good windows in a row', () => {
    let s = initialScaleState(STEP)
    for (let w = 0; w < 30; w++) s = stepScale(s, gpu(w % 2 ? BUDGET * 0.3 : BUDGET))
    expect(s.scale).toBeCloseTo(STEP)
  })

  it('counts a slow window soon after a step up as a failed try', () => {
    let s = run(initialScaleState(STEP ** 2), gaps(BUDGET), 1 + GOOD_TO_STEP_UP)
    expect(s.scale).toBeCloseTo(STEP)
    s = run(s, gaps(BUDGET), 2)
    s = run(s, gaps(BUDGET * 1.4), 1)
    expect(s.scale).toBeCloseTo(STEP ** 2)
    expect(s.failedAt).toBeCloseTo(STEP)
    expect(s.wait).toBe(FIRST_BACKOFF)
  })

  it('climbs back from the lowest scale as soon as the frames have room', () => {
    let s = run(initialScaleState(MIN_SCALE), gpu(BUDGET * 2), 2)
    s = run(s, gpu(BUDGET * 0.3), GOOD_TO_STEP_UP)
    expect(s.scale).toBeGreaterThan(MIN_SCALE)
  })

  it('keeps a step that held for a full window', () => {
    let s = initialScaleState(STEP)
    s = run(s, gaps(BUDGET), 1 + GOOD_TO_STEP_UP)
    s = run(s, gaps(BUDGET), 2)
    expect(s.scale).toBe(1)
  })
})

describe('a phone at the calm rate', () => {
  const CALM = 1000 / 30
  // a frame's cost at a scale, from its cost at scale 1; a quarter does not grow with the pixels
  const at = (full: number, scale: number) => full * (1 - PIXEL_SHARE + PIXEL_SHARE * scale * scale)
  const fenced = (p75: number): Window => ({ p75, budget: CALM, timed: true })

  it('keeps stepping down below 0.72 while it warms up and throttles', () => {
    let s = initialScaleState(1)
    let lowest = 1
    for (let w = 0; w < 90; w++) {
      // the cost at scale 1 rises from 28 to 90 ms over three minutes
      s = stepScale(s, fenced(at(28 + (62 * w) / 89, s.scale)))
      lowest = Math.min(lowest, s.scale)
    }
    expect(lowest).toBeLessThan(0.72)
    expect(s.scale).toBeCloseTo(MIN_SCALE)
  })

  it('climbs back to scale 1 and no further when frames are well under the budget', () => {
    let s = initialScaleState(MIN_SCALE)
    let highest = 0
    for (let w = 0; w < 60; w++) {
      s = stepScale(s, fenced(at(12, s.scale)))
      highest = Math.max(highest, s.scale)
    }
    expect(s.scale).toBe(1)
    expect(highest).toBe(1)
  })
})

describe('a GPU whose timer reads about one refresh interval whatever it draws', () => {
  // pace: the mean time between the window's frames over what the frame cap gives them
  const window = (p75: number, pace: number, budget = BUDGET): Window => ({ p75, budget, timed: true, pace })

  it('does not step down while the frames come on time', () => {
    // 60 windows are two minutes; the timer reads 18 to 26 ms against a budget of 16.67
    let s = initialScaleState(1)
    for (let w = 0; w < 60; w++) s = stepScale(s, window(18 + (w % 5) * 2, 1))
    expect(s.scale).toBe(1)
  })

  it('steps down as before when the timer is high and the frames come late', () => {
    const late = run(initialScaleState(1), window(BUDGET * 1.5, 2), 2)
    const unmeasured = run(initialScaleState(1), gpu(BUDGET * 1.5), 2)
    expect(late.scale).toBeLessThan(1)
    expect(late).toEqual(unmeasured)
  })

  it('steps back up as before once the cost has room again', () => {
    const down = run(initialScaleState(1), window(BUDGET * 1.5, 2), 2)
    const withPace = run(down, window(BUDGET * 0.5, 1), 40)
    const unmeasured = run(down, gpu(BUDGET * 0.5), 40)
    expect(withPace.scale).toBe(1)
    expect(withPace).toEqual(unmeasured)
  })

  it('leaves a phone at the calm rate as it was', () => {
    const CALM = 1000 / 30
    let withPace = initialScaleState(1)
    let unmeasured = initialScaleState(1)
    for (let w = 0; w < 90; w++) {
      // the cost rises from 28 to 90 ms; frames at the calm rate are late once it passes 33
      const cost = 28 + (62 * w) / 89
      withPace = stepScale(withPace, window(cost * withPace.scale, Math.max(1, (cost * withPace.scale) / CALM), CALM))
      unmeasured = stepScale(unmeasured, { p75: cost * unmeasured.scale, budget: CALM, timed: true })
    }
    expect(withPace).toEqual(unmeasured)
    expect(withPace.scale).toBeCloseTo(MIN_SCALE)
  })
})

describe('a start that read too low on a GPU that keeps its frames on time', () => {
  const window = (p75: number, pace: number): Window => ({ p75, budget: BUDGET, timed: true, pace })
  const at = (cost: number, scale: number): number => cost * (1 - PIXEL_SHARE + PIXEL_SHARE * scale * scale)

  it('steps back up to scale 1 when the timer reads over the budget and the frames come on time', () => {
    // 15 windows are half a minute; the timer reads 24 to 28 ms against a budget of 16.67
    let s = initialScaleState(0.9)
    for (let w = 0; w < 15; w++) s = stepScale(s, window(24 + (w % 3) * 2, 1))
    expect(s.scale).toBe(1)
  })

  it('leaves a timer that reads within the budget as it was', () => {
    // one refresh interval on time may be a GPU at its limit: only a reading the pace has shown wrong is set aside
    const withPace = run(initialScaleState(0.9), window(BUDGET, 1), 60)
    const unmeasured = run(initialScaleState(0.9), gpu(BUDGET), 60)
    expect(withPace).toEqual(unmeasured)
    expect(withPace.scale).toBeCloseTo(0.9)
  })

  it('stays at scale 1 after the step up', () => {
    const s = run(initialScaleState(0.9), window(26, 1), 75)
    expect(s.scale).toBe(1)
  })

  it('does not try scale 1 when the timer shows it is too slow there', () => {
    // the cost at scale 1 is 1.3 budgets, so frames come late there and on time one step lower
    let s = initialScaleState(0.9)
    let tries = 0
    for (let w = 0; w < 150; w++) {
      const cost = at(BUDGET * 1.3, s.scale)
      const next = stepScale(s, window(cost, Math.max(1, cost / BUDGET)))
      if (next.scale > s.scale) tries++
      s = next
    }
    expect(tries).toBe(0)
    expect(s.scale).toBeCloseTo(0.9)
  })

  it('leaves a timer without a measured pace as it was', () => {
    const s = run(initialScaleState(0.9), gpu(BUDGET), 60)
    expect(s.scale).toBeCloseTo(0.9)
  })
})

describe('a page that stays slow at the step it keeps trying', () => {
  // a quarter of the frame is fixed; the cost lands just over the budget one step above the lowest scale, just under it there, and every other window reads 3% cheaper
  const COST = 36.49
  const slowPage = (scale: number, window: number): Window => ({
    p75: COST * (0.25 + 0.75 * scale * scale) * (window % 2 === 0 ? 1.03 : 0.97),
    budget: BUDGET,
    timed: false,
  })

  it('records the step up that failed one window late, and holds off', () => {
    let s = run(initialScaleState(STEP), gaps(BUDGET), 1 + GOOD_TO_STEP_UP)
    expect(s.scale).toBe(1)
    // two windows inside the budget after the step up
    s = run(s, gaps(BUDGET * 1.05), 2)
    // the step up fails only now
    s = stepScale(s, gaps(BUDGET * 1.4))
    expect(s.scale).toBeCloseTo(STEP)
    expect(s.failedAt).toBe(1)
    expect(s.wait).toBe(FIRST_BACKOFF)
  })

  it('settles instead of moving between the two lowest scales', () => {
    let s = initialScaleState(1)
    let climbs = 0
    for (let w = 0; w < 200; w++) {
      const before = s.scale
      s = stepScale(s, slowPage(s.scale, w))
      if (w >= 60 && s.scale > before) climbs++
    }
    expect(s.scale).toBeCloseTo(MIN_SCALE)
    expect(climbs).toBeLessThanOrEqual(2)
  })
})

describe('a page that holds its scale and then loses one window', () => {
  // a tab switch or a collection pause: one window far over the budget, with frames well inside it before and after
  const fine = gaps(BUDGET * 0.8)
  const stall = gaps(BUDGET * 3)

  const backAtFull = (state: ScaleState): { state: ScaleState; windows: number } => {
    let s = stepScale(state, stall)
    let windows = 0
    while (s.scale < 1 && windows < 300) {
      s = stepScale(s, fine)
      windows++
    }
    return { state: s, windows }
  }

  it('costs the same after each stall, not longer every time', () => {
    let s = run(initialScaleState(1), fine, 40)
    const costs: number[] = []
    for (let stalls = 0; stalls < 4; stalls++) {
      const back = backAtFull(s)
      costs.push(back.windows)
      s = run(back.state, fine, 30)
    }
    expect(new Set(costs).size).toBe(1)
    expect(s.backoff).toBe(FIRST_BACKOFF)
  })

  it('leaves the wait of a step up that failed growing as before', () => {
    // the page is too slow at full resolution and fine one step below, so the scale it falls from never held
    let s = initialScaleState(STEP)
    const tries: number[] = []
    for (let w = 0; w < 400; w++) {
      const before = s.scale
      s = stepScale(s, gaps(s.scale >= 1 ? BUDGET * 1.4 : BUDGET))
      if (s.scale > before) tries.push(w)
    }
    const between = tries.slice(1).map((t, i) => t - tries[i]!)
    for (let i = 1; i < between.length; i++) expect(between[i]!).toBeGreaterThanOrEqual(between[i - 1]!)
    expect(s.backoff).toBeGreaterThan(FIRST_BACKOFF)
  })
})
