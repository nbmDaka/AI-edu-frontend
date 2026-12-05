import { api, ApiError } from '../api'

export const MAX_VIDEO_BYTES = 1024 ** 3
type Upload = { id: number; token: string; part_size: number }
type UploadedVideo = { id: number; name: string; url: string }

async function retryRequest<T>(send: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted()
    try {
      return await send()
    } catch (error) {
      const transient = error instanceof TypeError || (error instanceof ApiError && [408, 429, 500, 502, 503, 504].includes(error.status))
      if (!transient || signal?.aborted || attempt >= 2) throw error
      await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt))
    }
  }
}

export async function uploadLectureVideo(file: File, signal: AbortSignal, onProgress: (progress: number) => void): Promise<UploadedVideo> {
  signal.throwIfAborted()
  const session = await api<Upload>('media/videos/uploads/', 'POST', { name: file.name, size: file.size })
  const path = `media/videos/uploads/${session.id}/`
  try {
    for (let offset = 0, part = 1; offset < file.size; offset += session.part_size, part++) {
      const end = Math.min(offset + session.part_size, file.size)
      const body = new FormData()
      body.append('token', session.token)
      body.append('file', file.slice(offset, end), 'video.part')
      await retryRequest(() => api<void>(`${path}${part}/`, 'PUT', body, signal), signal)
      onProgress(Math.round(100 * end / file.size))
    }
    return await retryRequest(() => api<UploadedVideo>(path, 'POST', { token: session.token }, signal), signal)
  } catch (error) {
    // The session can be aborted even after the original request signal has been cancelled.
    void retryRequest(() => api<void>(path, 'PUT', { token: session.token })).catch(() => {})
    throw error
  }
}
