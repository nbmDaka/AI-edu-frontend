import { useRef, useState } from 'react'
import { useI18n } from '../i18n'
import { uploadedVideoUrl, videoSource } from './video'

export function LectureVideoPlayer({ link, className, title, src, showInvalid = false }: {
  link?: string; className?: string; title?: string; src?: string; showInvalid?: boolean
}) {
  const { t } = useI18n()
  const video = useRef<HTMLVideoElement>(null)
  const [failedSource, setFailedSource] = useState<string>()
  const source = src ? { kind: 'file', src } : videoSource(link ?? '')
  if (!source) return showInvalid ? <p>{t('Некорректная ссылка на видео')}</p> : null
  const label = title || t('Видео лекции')
  if (source.kind === 'embed') {
    return <div className={className}><iframe src={source.src} title={label} loading="lazy" allowFullScreen referrerPolicy="strict-origin-when-cross-origin"/></div>
  }
  return <div className={className}>
    <video ref={video} src={source.src} aria-label={label} controls playsInline preload="none" onError={() => setFailedSource(source.src)}/>
    {failedSource === source.src && <div className="lecture-video-error">
      <p role="alert">{t('Не удалось воспроизвести видео. Проверьте подключение или формат файла.')}</p>
      <button type="button" onClick={() => {
        setFailedSource(undefined)
        video.current?.load()
        void video.current?.play().catch(() => {})
      }}>{t('Повторить воспроизведение')}</button>
    </div>}
  </div>
}

export function UploadedLectureVideo({ media, title }: { media: number | null; title: string }) {
  if (!media || !Number.isSafeInteger(media) || media < 1) return null
  return <figure className="lecture-video">
    <LectureVideoPlayer src={uploadedVideoUrl(media)} title={title}/>
    {title && <figcaption>{title}</figcaption>}
  </figure>
}
