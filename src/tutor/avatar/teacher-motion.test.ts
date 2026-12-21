import { describe, expect, it } from 'vitest'
import { responseCue, smoothChannel, TeacherMotion, type TeacherBehavior } from './teacher-motion'

function step(motion: TeacherMotion, mode: TeacherBehavior, frames: number, reduced = false) {
  for (let i = 0; i < frames; i++) motion.update(1 / 60, mode, reduced, true)
}

describe('teacher articulation', () => {
  it('softens the onset but not subsequent consonants', () => {
    const first = smoothChannel('mouthclose', 0, 1, 1 / 60, 1 / 60)
    expect(first).toBeGreaterThan(.3)
    expect(first).toBeLessThan(.45)
    expect(smoothChannel('mouthclose', 0, 1, 1 / 60, .1)).toBeGreaterThan(.65)
  })

  it.each([30, 60, 120])('follows a short lip closure and releases it at %i fps', fps => {
    let lip = 0
    let jaw = 0
    for (let i = 0; i < fps / 15; i++) {
      lip = smoothChannel('mouthclose', lip, 1, 1 / fps, .5)
      jaw = smoothChannel('jawopen', jaw, 1, 1 / fps, .5)
    }
    expect(lip).toBeGreaterThan(.98)
    expect(jaw).toBeGreaterThan(.94)
    expect(jaw).toBeLessThan(lip)
    for (let i = 0; i < fps / 15; i++) lip = smoothChannel('mouthclose', lip, 0, 1 / fps, .6)
    expect(lip).toBeLessThan(.06)
  })

  it('relaxes across missing audio without freezing or snapping shut', () => {
    let jaw = smoothChannel('jawopen', 1, 0, 1 / 60, 0)
    expect(jaw).toBeGreaterThan(.75)
    expect(jaw).toBeLessThan(1)
    for (let i = 0; i < 20; i++) jaw = smoothChannel('jawopen', jaw, 0, 1 / 60, 0)
    expect(jaw).toBeLessThan(.01)
  })

  it('eases the mouth corners into rest after the jaw, without blurring speech', () => {
    const released = (name: string) => smoothChannel(name, .45, 0, .05, 0)
    expect(released('mouthsmileleft')).toBeGreaterThan(released('jawopen'))
    expect(released('jawopen')).toBeCloseTo(released('mouthclose'))
    expect(smoothChannel('mouthsmileleft', .45, 0, .05, .2)).toBeLessThan(.05)
  })

  it('nods once per response and does not impose a smile on speech', () => {
    const m = new TeacherMotion()
    step(m, 'speaking', 16)
    expect(m.pitch).toBeGreaterThan(.01)
    expect(m.target('mouthsmileleft', 0, false)).toBe(0)
    expect(m.target('jawleft', .4, false)).toBeCloseTo(.22)
    expect(m.target('jawopen', .4, false)).toBe(.4)
    step(m, 'speaking', 60)
    expect(m.pitch).toBeLessThan(.001)
  })
})

describe('teacher attention', () => {
  it('acknowledges a sustained question only once', () => {
    const m = new TeacherMotion()
    step(m, 'listening', 30)
    expect(m.pitch).toBe(0)
    step(m, 'listening', 25)
    expect(m.pitch).toBeGreaterThan(.015)
    step(m, 'listening', 60)
    expect(m.pitch).toBeLessThan(.001)
    step(m, 'listening', 120)
    expect(m.pitch).toBeLessThan(.001)
  })

  it('looks toward the lecture before turning the head, then returns to the viewer', () => {
    const m = new TeacherMotion()
    step(m, 'thinking', 6)
    expect(m.target('eyelookinleft', 0, false)).toBe(0)
    step(m, 'thinking', 8)
    const initialYaw = m.yaw
    expect(m.target('eyelookinleft', 0, false)).toBeCloseTo(.13)
    step(m, 'thinking', 20)
    expect(m.yaw).toBeLessThan(initialYaw)
    expect(m.yaw).toBeLessThan(-.02)
    step(m, 'thinking', 58)
    expect(m.target('eyelookinleft', 0, false)).toBe(0)
    expect(Math.abs(m.yaw)).toBeLessThan(.006)
  })

  it.each([30, 60, 120])('does not add idle blinks between tracked blinks at %i fps', fps => {
    const m = new TeacherMotion()
    for (let i = 0; i < 11 * fps; i++) {
      const raw = [1.56, 4.56, 7.76].some(t => Math.abs(t - i / fps) < .06) ? .97 : 0
      m.update(1 / fps, 'speaking', false, true, undefined, raw)
      expect(m.target('eyeblinkleft', raw, false)).toBe(raw || .035)
      expect(m.target('eyeblinkright', raw, false)).toBe(raw || .035)
    }
    let peak = 0
    for (let i = 0; i < 2 * fps; i++) {
      m.update(1 / fps, 'idle', false, true)
      peak = Math.max(peak, m.target('eyeblinkleft', 0, false))
    }
    expect(peak).toBeGreaterThan(.9)
  })

  it('keeps attention on the speaker during a long question', () => {
    const m = new TeacherMotion()
    for (let i = 0; i < 540; i++) {
      m.update(1 / 60, 'listening', false, true)
      expect(m.target('eyelookdownright', 0, false)).toBe(0)
      expect(m.target('eyelookoutleft', 0, false)).toBe(0)
    }
  })

  it('listens, glances briefly while thinking and returns to the viewer', () => {
    const m = new TeacherMotion()
    step(m, 'listening', 30)
    expect(m.roll).toBeLessThan(-.01)
    expect(m.target('browinnerup', 0, false)).toBeGreaterThan(0)
    step(m, 'thinking', 20)
    const left = m.target('eyelookinleft', 0, false)
    expect(left).toBeGreaterThan(0)
    expect(m.target('eyelookoutright', 0, false)).toBe(left)
    expect(m.target('eyelookoutleft', 0, false)).toBe(0)
    expect(m.target('eyelookinleft', .02, true)).toBe(.02)
    step(m, 'thinking', 60)
    expect(m.target('eyelookinleft', 0, false)).toBe(0)
  })

  it('closes both eyelids briefly and respects the manual blink switch', () => {
    const m = new TeacherMotion()
    step(m, 'idle', 209)
    expect(m.target('eyeblinkleft', 0, false)).toBe(1)
    expect(m.target('eyeblinkright', 0, false)).toBe(1)
    m.update(1 / 60, 'idle', false, false)
    expect(m.target('eyeblinkleft', .3, false)).toBe(.3)
    step(m, 'idle', 10)
    expect(m.target('eyeblinkleft', 0, false)).toBeCloseTo(.035)
  })

  it('honors reduced motion without muting speech or recorded expressions', () => {
    const m = new TeacherMotion()
    for (const mode of ['listening', 'thinking', 'speaking'] as const) {
      step(m, mode, 15, true)
      expect([m.yaw, m.roll, m.pitch, m.breath]).toEqual([0, 0, 0, 0])
      expect(m.target('eyelookinleft', 0, false)).toBe(0)
      expect(m.target('browinnerup', .3, false)).toBe(.3)
      expect(m.target('mouthclose', 1, false)).toBe(1)
    }
  })
})

describe('teacher response cues', () => {
  it.each([30, 60, 120])('accents a new phrase, not syllables or closely spaced pauses at %i fps', fps => {
    const m = new TeacherMotion()
    let peak = 0
    for (let i = 0; i < 4 * fps; i++) {
      const time = i / fps
      const jaw = time < 1.6 || (time >= 2 && time < 2.8) || time >= 3.2 ? .26 : .03
      m.update(1 / fps, 'speaking', false, true, { cue: 'neutral', time, duration: 5 }, 0, jaw)
      const brow = m.target('browouterupright', 0, false)
      if (time < 2 || time > 2.75) expect(brow).toBe(0)
      peak = Math.max(peak, brow)
      expect(m.target('jawopen', jaw, false)).toBe(jaw)
      expect(m.target('mouthclose', .72, false)).toBe(.72)
      expect(m.target('browinnerup', .35, false)).toBe(.35)
    }
    expect(peak).toBeCloseTo(.12)
  })

  it.each(['missing', 'seek', 'rewind', 'reduced', 'short', 'stalled'])('skips false accents: %s', scenario => {
    const m = new TeacherMotion()
    const sample = (time: number, jaw?: number) => m.update(.05, 'speaking', scenario === 'reduced', true,
      { cue: 'neutral', time, duration: 8 }, 0, jaw)
    for (let i = 0; i < 10; i++) {
      const quiet = scenario === 'short' && i < 7 ? .2 : 0
      sample(scenario === 'stalled' ? 2 : 2 + i * .05, scenario === 'missing' ? undefined : quiet)
    }
    const start = scenario === 'seek' ? 4 : scenario === 'rewind' ? 1.7 : 2.5
    for (let i = 0; i < 15; i++) {
      sample(start + i * .05, .24)
      expect(m.target('browouterupleft', 0, false)).toBe(0)
    }
  })

  it('distinguishes a greeting from praise without replacing the mouth shapes', () => {
    const m = new TeacherMotion()
    m.update(.033, 'speaking', false, true, { time: .65, duration: 4, cue: 'greeting' })
    const brow = m.target('browouterupleft', 0, false)
    const squint = m.target('eyesquintright', 0, false)
    m.update(.033, 'speaking', false, true, { time: .65, duration: 4, cue: 'praise' })
    expect(m.target('browouterupleft', 0, false)).toBeLessThan(brow)
    expect(m.target('eyesquintright', 0, false)).toBeGreaterThan(squint)
    expect(m.target('mouthsmileleft', .03, false)).toBe(.03)
  })

  it.each([
    ['Здравствуйте! Начнём.', 'greeting'],
    [' Верно! Продолжим.', 'praise'],
    ['Всё верно.', 'praise'],
    ['Не совсем так. Обратите внимание:', 'correction'],
    ['Давайте уточним, что здесь происходит.', 'correction'],
    ['Важно помнить: модель может ошибиться.', 'emphasis'],
    ['Обратите внимание на результат.', 'emphasis'],
    ['«Верно!» - пример в лекции.', 'neutral'],
    ['Верно ли указано число?', 'neutral'],
    ['Верно', 'neutral'],
    ['Верно, но не полностью.', 'neutral'],
    ['Не всё верно.', 'neutral'],
    ['Модель отвечает: отлично!', 'neutral'],
  ])('recognizes only a clear opening: %s', (reply, expected) => {
    expect(responseCue(reply)).toBe(expected)
  })

  it('times expression to audio, preserves speech and releases the face before the end', () => {
    const m = new TeacherMotion()
    const sample = (time: number, reduced = false) =>
      m.update(.016, 'speaking', reduced, true, { time, duration: .95, cue: 'praise' })
    sample(0)
    expect(m.target('cheeksquintleft', 0, false)).toBe(0)
    sample(.65)
    expect(m.target('cheeksquintleft', 0, false)).toBeCloseTo(.14)
    expect(m.target('cheeksquintright', .4, false)).toBe(.4)
    expect(m.target('mouthsmileright', 0, false)).toBe(0)
    expect(m.target('mouthclose', .8, false)).toBe(.8)
    sample(.95)
    expect(m.target('cheeksquintleft', 0, false)).toBe(0)
    sample(.65, true)
    expect(m.target('browouterupleft', 0, false)).toBe(0)
  })

  it('corrects without a positive nod and emphasizes without forcing a smile', () => {
    const m = new TeacherMotion()
    m.update(.033, 'speaking', false, true, { time: .3, duration: 3, cue: 'correction' })
    expect(m.pitch).toBe(0)
    expect(m.roll).toBeGreaterThan(0)
    expect(m.target('browinnerup', 0, false)).toBeGreaterThan(0)
    m.update(.033, 'speaking', false, true, { time: .525, duration: 3, cue: 'emphasis' })
    expect(m.target('browouterupright', 0, false)).toBeCloseTo(.14)
    expect(m.target('mouthsmileleft', 0, false)).toBe(0)
  })
})
