export type TeacherBehavior = 'idle' | 'listening' | 'thinking' | 'speaking'
export type TeacherCue = 'neutral' | 'greeting' | 'praise' | 'correction' | 'emphasis'
export type SpeechCue = { cue: TeacherCue; time: number; duration: number }

// Only classify the tutor's opening, never the student's question or lesson data.
export function responseCue(reply: string): TeacherCue {
  const text = reply.slice(0, 160).trimStart().toLowerCase().replace(/ё/g, 'е')
  if (/^(здравствуйте|привет|доброе утро|добрый день|добрый вечер)[!.,:]/.test(text)) return 'greeting'
  if (/^(не совсем|не совсем верно|не совсем так|это неверно|это не так|давайте уточним|здесь есть неточность)[!.,:]/.test(text)) return 'correction'
  if (/^(верно|все верно|совершенно верно|правильно|отлично|вы правы|вы ответили правильно|хорошая работа)[!.]/.test(text)) return 'praise'
  if (/^обратите внимание на /.test(text) || /^(обратите внимание|важно|важно помнить|главное|ключевой момент)([,:.!]| - )/.test(text)) return 'emphasis'
  return 'neutral'
}

const approach = (value: number, target: number, dt: number, tau: number) =>
  value + (target - value) * (1 - Math.exp(-dt / tau))

// A2F interpolates the phonemes already. A long release here smears lip closures.
export function smoothChannel(key: string, value: number, target: number, dt: number, poseAge: number) {
  if (key.startsWith('eyeblink')) return approach(value, target, dt, .009)
  if (key.startsWith('eyelook')) return approach(value, target, dt, .035)
  if (poseAge > 0 && (key.startsWith('mouth') || key.startsWith('jaw'))) {
    // Ease only the first source frame after silence, not every packet or syllable.
    if (poseAge <= 1 / 30) return approach(value, target, dt, .036)
    if (key.startsWith('mouth')) return approach(value, target, dt, target > value ? .014 : .022)
    return approach(value, target, dt, target > value ? .022 : .032)
  }
  // Missing packets and stops should relax the face, not snap it shut.
  if (key.startsWith('mouthsmile') || key.startsWith('mouthfrown')) return approach(value, target, dt, .125)
  return approach(value, target, dt, .075)
}

export class TeacherMotion {
  private mode: TeacherBehavior = 'idle'
  private age = 0
  private elapsed = 0
  private nextBlink = 3.4
  private nextGlance = 1.8
  private glance = 0
  private blink = 0
  private gazeX = 0
  private gazeY = 0
  private brow = 0
  private outerBrow = 0
  private cheek = 0
  private smile = 0
  pitch = 0
  yaw = 0
  roll = 0
  breath = 0

  update(dt: number, mode: TeacherBehavior, reduced: boolean, blinkEnabled: boolean, speech?: SpeechCue) {
    if (mode !== this.mode) {
      this.age = 0
      this.mode = mode
      this.glance = 0
      this.nextGlance = this.elapsed + 1.6 + Math.random()
    }
    this.elapsed += dt
    this.age += dt
    if (this.elapsed > this.nextBlink + .22) this.nextBlink = this.elapsed + 2.8 + Math.random() * 3
    const phase = this.elapsed - this.nextBlink
    // A quick close, a brief hold and a slower reopening.
    const closure = phase > 0 ? Math.sin(Math.PI * .5 * Math.min(1, phase / .065, (.22 - phase) / .125)) ** 2 : 0
    this.blink = !reduced && blinkEnabled ? Math.max(.035, closure) : 0

    if (this.elapsed >= this.nextGlance) {
      this.glance = (Math.random() - .5) * .14
      this.nextGlance = this.elapsed + 2 + Math.random() * 2
    }
    const thinking = mode === 'thinking' && this.age < 1.2
    const listening = mode === 'listening'
    const speaking = mode === 'speaking'
    // Use the sound clock so buffering, partial text and replay don't trigger a second nod.
    const time = speech?.time ?? this.age
    const cue = speech?.cue ?? 'neutral'
    const fade = speech ? Math.min(1, Math.max(0, (speech.duration - time) / .18)) : 1
    const pulse = (seconds: number) => speaking && !reduced && time < seconds
      ? Math.sin(Math.PI * time / seconds) ** 2 * fade : 0
    const nod = cue === 'correction' ? 0 : pulse(cue === 'praise' ? .65 : .52)
    const friendly = cue === 'praise' || cue === 'greeting' ? pulse(1.3) : 0
    const correction = cue === 'correction' ? pulse(1.4) : 0
    const emphasis = cue === 'emphasis' ? pulse(1.05) : 0
    const drift = this.nextGlance - this.elapsed < .45 ? this.glance : 0
    this.gazeX = reduced ? 0 : thinking ? .13 : drift
    this.gazeY = reduced ? 0 : thinking ? .105 : Math.abs(drift) * .4
    this.brow = reduced ? 0 : listening ? .085 : .08 * nod + .12 * correction + .07 * emphasis
    this.outerBrow = .14 * emphasis + .07 * friendly
    this.smile = reduced || speaking || thinking ? 0 : listening ? .09 : .055
    this.cheek = this.smile * .6 + .14 * friendly

    // Radians and metres. Lean only slightly so the fixed portrait stays framed.
    const turn = speaking && speech ? .014 * Math.sin(time * 1.43) * Math.min(1, time) * fade : 0
    this.pitch = approach(this.pitch, reduced ? 0 : .033 * nod + .017 * emphasis + (thinking ? .018 : 0), dt, .09)
    this.yaw = approach(this.yaw, reduced ? 0 : thinking ? .03 : turn + .006 * Math.sin(this.elapsed * 1.12), dt, .22)
    this.roll = approach(this.roll, reduced ? 0 : listening ? -.021 : .018 * correction, dt, .28)
    this.breath = reduced ? 0 : .0013 * Math.sin(this.elapsed * 1.45)
  }

  target(key: string, raw: number, trackedGaze: boolean): number {
    // Keep lateral jaw drift subtle without reducing vertical articulation.
    if (this.mode === 'speaking' && (key === 'jawleft' || key === 'jawright')) return raw * .55
    if (key.startsWith('eyeblink')) return Math.max(raw, this.blink)
    if (key === 'browinnerup') return Math.max(raw, this.brow)
    if (key.startsWith('browouterup')) return Math.max(raw, this.outerBrow)
    if (key.startsWith('mouthsmile')) return Math.max(raw, this.smile)
    if (key.startsWith('cheeksquint')) return Math.max(raw, this.cheek)
    if (trackedGaze) return raw
    // Both eyes look in the same direction; the two medial channels are mirrored.
    switch (key) {
      case 'eyelookinleft': case 'eyelookoutright': return Math.max(raw, this.gazeX)
      case 'eyelookinright': case 'eyelookoutleft': return Math.max(raw, -this.gazeX)
      case 'eyelookdownleft': case 'eyelookdownright': return Math.max(raw, this.gazeY)
      default: return raw
    }
  }
}
