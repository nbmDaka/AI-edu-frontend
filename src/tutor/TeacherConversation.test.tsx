import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import type { TeacherScene } from './avatar/TeacherScene'
import { TutorPanel } from './TutorPanel'
import { sendTutorMessage } from './client'

type Sample = NonNullable<ConstructorParameters<typeof TeacherScene>[2]>
const test = vi.hoisted(() => ({
  sample: undefined as Sample | undefined,
  voice: { recording: false, transcribing: false, stopSpeech: vi.fn(), unlockAudio: vi.fn() },
  live: { enabled: false, hearing: false, transcribing: false, stop: vi.fn() },
  names: ['jawOpen', ...Array.from({ length: 51 }, (_, i) => 'channel' + i)],
  stopSource: vi.fn(),
  clock: 0,
}))
vi.mock('./client', () => ({ sendTutorMessage: vi.fn() }))
vi.mock('./useTutorVoice', () => ({ useTutorVoice: () => test.voice }))
vi.mock('./useVoiceConversation', () => ({ useVoiceConversation: () => test.live }))
vi.mock('./avatar/TeacherScene', () => ({
  TeacherScene: class {
    constructor(_host: HTMLElement, _error: unknown, sample: Sample) { test.sample = sample }
    async load() {}
    reset() {}
    dispose() { test.sample = undefined }
    inspect() { return { morphNames: test.names } }
  },
}))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  sessionStorage.clear()
  test.live.enabled = test.live.hearing = test.live.transcribing = false
  test.voice.recording = test.voice.transcribing = false
  test.clock = 0
})

async function mountTeacher() {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    enabled: true, model_url: '/api/v1/tutor/avatar/model/test', expires_at: Date.now() / 1000 + 60,
  })))
  vi.stubGlobal('AudioContext', class {
    state = 'running'
    get currentTime() { return test.clock }
    async resume() {}
    async close() {}
    createBuffer() { return { copyToChannel() {} } }
    createBufferSource() { return { connect() {}, disconnect() {}, start() {}, stop: test.stopSource } }
  })
  const client = new QueryClient()
  client.setQueryData(['me'], { id: 1 })
  const panel = () => <QueryClientProvider client={client}>
    <TutorPanel contextType="item" contextId="lecture-a" lessonTitle="Оценивание"/>
  </QueryClientProvider>
  const view = render(panel())
  await waitFor(() => expect(test.sample).toBeDefined())
  return () => view.rerender(panel())
}

it('reacts to actual live speech and push-to-record, not an open silent microphone', async () => {
  test.live.enabled = true
  const refresh = await mountTeacher()
  expect(test.sample!()?.behavior).toBe('idle')
  test.live.hearing = true
  refresh()
  expect(test.sample!()?.behavior).toBe('listening')
  test.live.hearing = false
  test.live.transcribing = true
  refresh()
  expect(test.sample!()?.behavior).toBe('thinking')
  test.live.transcribing = test.live.enabled = false
  test.voice.recording = true
  refresh()
  expect(test.sample!()?.behavior).toBe('listening')
  test.voice.recording = false
  refresh()
  expect(test.sample!()?.behavior).toBe('idle')
})

function emitSpeech(emit: Parameters<typeof sendTutorMessage>[2]) {
  emit('avatar', { kind: 'start', engine: 'nvidia-audio2face-sdk-mark-2.3' })
  emit('avatar', { kind: 'segment', offset: 0, sampleRate: 24000, pcm: btoa('\0'.repeat(24000)),
    names: test.names, frames: [{ t: 0, weights: test.names.map((_, i) => i ? 0 : .4) }] })
  emit('avatar', { kind: 'end', duration: .5 })
  emit('done', {})
}

it.each(['.tutor-avatar-stop', '.tutor-message-tools button'])('stops speech and animation with %s after the last text chunk', async selector => {
  const transport = vi.mocked(sendTutorMessage)
  let finish!: () => void
  transport.mockImplementationOnce(async (_, __, emit) => {
    await new Promise<void>(resolve => { finish = resolve })
    emit('chunk', { text: 'Всё ве' })
    emit('chunk', { text: 'рно! Ответ на вопрос' })
    emitSpeech(emit)
  })
  await mountTeacher()
  fireEvent.click(screen.getByRole('button', { name: 'Пример' }))
  expect(test.sample!()?.behavior).toBe('thinking')
  await act(async () => finish())
  expect(transport.mock.calls[0][0].avatar).toBe(true)
  act(() => { test.sample!() })
  test.clock = .2
  expect(test.sample!()).toMatchObject({ behavior: 'speaking', weights: { jawOpen: .4 }, speech: { cue: 'praise', duration: .5 } })
  fireEvent.click(screen.getByLabelText('Остановить озвучку', { selector }))
  expect(test.stopSource).toHaveBeenCalledOnce()
  expect(test.sample!()).toEqual({ behavior: 'idle', weights: {} })
  expect(screen.getByText('Всё верно! Ответ на вопрос')).toBeTruthy()
})

it('replays the chosen answer with its cue without carrying it into another question', async () => {
  const transport = vi.mocked(sendTutorMessage)
  transport.mockImplementationOnce(async (_, __, emit) => {
    emit('chunk', { text: 'Важно: сверяйте источники.' })
    emit('done', {})
  }).mockImplementationOnce(async (input, _, emit) => {
    expect(input.avatar_speech).toBe(true)
    emitSpeech(emit)
  }).mockImplementationOnce(async (_, __, emit) => {
    emit('chunk', { text: 'Начнём с примера.' })
    emitSpeech(emit)
  })
  await mountTeacher()
  fireEvent.click(screen.getByRole('button', { name: 'Пример' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Озвучить ответ' }))
  await act(async () => { test.sample!() })
  expect(test.sample!()?.speech?.cue).toBe('emphasis')
  fireEvent.click(screen.getByLabelText('Остановить озвучку', { selector: '.tutor-avatar-stop' }))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Верно! Что дальше?' } })
  fireEvent.click(screen.getByRole('button', { name: 'Отправить вопрос' }))
  await screen.findByText('Начнём с примера.')
  act(() => { test.sample!() })
  expect(test.sample!()?.speech?.cue).toBe('neutral')
})
