import { describe, expect, it } from 'vitest'

import { FrameTimer } from './gpuTimer'

interface Query {
  ready: boolean
  ns: number
}

// just enough of WebGL 2 with the timer extension to drive a FrameTimer
function fakeGl(timer = true) {
  const ext = { TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 }
  const gl = {
    QUERY_RESULT_AVAILABLE: 3,
    QUERY_RESULT: 4,
    disjoint: false,
    created: [] as Query[],
    deleted: [] as Query[],
    open: 0,
    getExtension: () => (timer ? ext : null),
    createQuery: () => {
      const q = { ready: false, ns: 0 }
      gl.created.push(q)
      return q
    },
    beginQuery: () => {
      gl.open++
    },
    endQuery: () => {
      gl.open--
    },
    deleteQuery: (q: Query) => {
      gl.deleted.push(q)
    },
    getParameter: (p: number) => (p === ext.GPU_DISJOINT_EXT ? gl.disjoint : null),
    getQueryParameter: (q: Query, p: number) => (p === gl.QUERY_RESULT_AVAILABLE ? q.ready : q.ns),
  }
  return gl
}
const timerOn = (gl: ReturnType<typeof fakeGl>) => new FrameTimer(gl as unknown as WebGL2RenderingContext)
// each query made was deleted once: the fake queries can look alike, so by identity, not by value
const expectAllDeleted = (gl: ReturnType<typeof fakeGl>) => {
  expect(gl.deleted).toHaveLength(gl.created.length)
  for (const q of gl.created) expect(gl.deleted).toContain(q)
}

describe('frame timer', () => {
  it('hands over finished frames in milliseconds, oldest first, each once', () => {
    const gl = fakeGl()
    const timer = timerOn(gl)
    for (const ns of [4e6, 7.5e6]) {
      timer.begin()
      timer.end()
      gl.created.at(-1)!.ns = ns
    }
    const into: number[] = []
    timer.collect(into)
    expect(into).toEqual([])
    gl.created[1]!.ready = true
    timer.collect(into)
    expect(into).toEqual([])
    gl.created[0]!.ready = true
    timer.collect(into)
    expect(into).toEqual([4, 7.5])
    timer.collect(into)
    expect(into).toEqual([4, 7.5])
    expectAllDeleted(gl)
  })

  it('drops frames the GPU could not time', () => {
    const gl = fakeGl()
    const timer = timerOn(gl)
    timer.begin()
    timer.end()
    gl.created[0]!.ready = true
    gl.disjoint = true
    const into: number[] = []
    timer.collect(into)
    expect(into).toEqual([])
    expectAllDeleted(gl)
  })

  it('keeps one query open at a time and only a few waiting', () => {
    const gl = fakeGl()
    const timer = timerOn(gl)
    timer.begin()
    timer.begin()
    expect(gl.created).toHaveLength(1)
    for (let i = 0; i < 20; i++) {
      timer.begin()
      timer.end()
    }
    expect(gl.created).toHaveLength(5)
    expect(gl.open).toBe(0)
  })

  it('closes and deletes its queries when disposed', () => {
    const gl = fakeGl()
    const timer = timerOn(gl)
    timer.begin()
    timer.end()
    timer.begin()
    timer.dispose()
    expect(gl.open).toBe(0)
    expectAllDeleted(gl)
  })

  it('does nothing without the timer', () => {
    const gl = fakeGl(false)
    const timer = timerOn(gl)
    expect(timer.available).toBe(false)
    timer.begin()
    timer.end()
    const into: number[] = []
    timer.collect(into)
    expect(gl.created).toHaveLength(0)
    expect(into).toEqual([])
  })
})
