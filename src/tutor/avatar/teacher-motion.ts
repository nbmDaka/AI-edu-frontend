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

function glanceWeight(age: number, duration: number) {
  if (age <= 0 || age >= duration) return 0
  const t = Math.min(1, age / .105, (duration - age) / .165)
  return t * t * (3 - 2 * t)
}

function pulse(age: number, duration: number) {
  return age > 0 && age < duration ? Math.sin(Math.PI * age / duration) ** 2 : 0
}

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
  private glanceStart = 0
  private glance = 0
  private blink = 0
  private gazeX = 0
  private gazeY = 0
  private brow = 0
  private outerBrow = 0
  private cheek = 0
  private squint = 0
  private smile = 0
  private lastSample = -1
  private quietTime = 0
  private accentStart = -Infinity
  pitch = 0
  yaw = 0
  roll = 0
  breath = 0

  // Use pauses in recorded articulation, not a periodic animation. A missing
  // packet or a seek is not evidence that the speaker paused between phrases.
  private phraseAccent(speech?: SpeechCue, jaw?: number) {
    const time = speech?.time ?? -1
    const delta = time - this.lastSample
    this.lastSample = time
    if (time < 0 || delta < 0 || delta > .2 || jaw === undefined) {
      this.quietTime = 0
      this.accentStart = -Infinity
      return 0
    }
    if (jaw < .085) this.quietTime += delta
    else if (jaw > .135 || this.quietTime < .32) {
      if (this.quietTime >= .32 && time > 1.55 && time - this.accentStart > 2.4) this.accentStart = time
      this.quietTime = 0
    }
    return pulse(time - this.accentStart, .72)
  }

  update(dt: number, mode: TeacherBehavior, reduced: boolean, blinkEnabled: boolean, speech?: SpeechCue, sourceBlink = 0, jawOpen?: number) {
    if (mode !== this.mode) {
      this.age = 0
      this.mode = mode
      this.glance = 0
      this.nextGlance = this.elapsed + 1.6 + Math.random()
      // Let the speaker's first recorded blink arrive, but finish a blink already in progress.
      if (mode === 'speaking' && this.elapsed < this.nextBlink) this.nextBlink = Math.max(this.nextBlink, this.elapsed + 2)
    }
    this.elapsed += dt
    this.age += dt
    // Audio2Face can supply the entire eyelid motion. Defer the procedural
    // fallback as long as those blinks keep arriving, including across pauses.
    if (sourceBlink > .12) this.nextBlink = this.elapsed + 4.8
    else if (this.elapsed > this.nextBlink + .22) this.nextBlink = this.elapsed + 2.8 + Math.random() * 3
    const phase = this.elapsed - this.nextBlink
    // A quick close, a brief hold and a slower reopening.
    const closure = phase > 0 ? Math.sin(Math.PI * .5 * Math.min(1, phase / .065, (.22 - phase) / .125)) ** 2 : 0
    this.blink = !reduced && blinkEnabled ? Math.max(.035, closure) : 0

    if (this.elapsed >= this.nextGlance && mode !== 'listening') {
      this.glanceStart = this.elapsed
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
    const opening = (seconds: number) => speaking && !reduced ? pulse(time, seconds) * fade : 0
    const nod = cue === 'correction' ? 0 : opening(cue === 'praise' ? .65 : .52)
    const friendly = cue === 'praise' || cue === 'greeting' ? opening(1.3) : 0
    const correction = cue === 'correction' ? opening(1.4) : 0
    const emphasis = cue === 'emphasis' ? opening(1.05) : 0
    const accent = this.phraseAccent(speaking && !reduced ? speech : undefined, jawOpen) * fade
    const acknowledge = listening && !reduced ? pulse(this.age - .55, .65) : 0
    const drift = this.glance * glanceWeight(this.elapsed - this.glanceStart, .42)
    const focus = thinking ? glanceWeight(this.age - .12, .92) : 0
    this.gazeX = reduced ? 0 : .13 * focus + drift
    this.gazeY = reduced ? 0 : .105 * focus + Math.abs(drift) * .4
    this.brow = reduced ? 0 : listening ? .09 + .06 * acknowledge :
      .08 * nod + .18 * correction + .12 * emphasis + .095 * accent + .06 * focus
    this.outerBrow = .14 * emphasis + (cue === 'greeting' ? .18 : .11) * friendly + .12 * accent
    this.smile = reduced || speaking || thinking ? 0 : listening ? .09 : .055
    this.cheek = this.smile * .6 + .14 * friendly
    this.squint = (cue === 'praise' ? .09 : .045) * friendly + .04 * acknowledge

    // Positive gazeX looks towards the lesson on the viewer's left. On the
    // exported rig that is negative yaw. Let the head follow the eyes, not lead.
    this.pitch = approach(this.pitch, reduced ? 0 :
      .033 * nod + .017 * emphasis + .018 * focus + .023 * acknowledge + .016 * accent, dt, .09)
    this.yaw = approach(this.yaw, reduced ? 0 : -.28 * this.gazeX + .004 * Math.sin(this.elapsed * 1.12), dt, .19)
    this.roll = approach(this.roll, reduced ? 0 : listening ? -.021 : .028 * correction - .017 * friendly, dt, .28)
    this.breath = reduced ? 0 : .0013 * Math.sin(this.elapsed * 1.45)
  }

  target(key: string, raw: number, trackedGaze: boolean): number {
    // Keep lateral jaw drift subtle without reducing vertical articulation.
    if (this.mode === 'speaking' && (key === 'jawleft' || key === 'jawright')) return raw * .55
    if (key.startsWith('eyeblink')) return Math.max(raw, this.blink)
    if (key.startsWith('eyesquint')) return Math.max(raw, this.squint)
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
