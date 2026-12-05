import type { JSONContent } from '@tiptap/core'
import type { Block } from '../api'
import { parseLessonContent } from '../components/LessonTextEditor'
import { uploadedVideoUrl } from './video'

// Keep uploaded media in separate rows for backend access and deletion checks.
export function blocksToDocument(blocks: Block[]): JSONContent {
  const content = blocks.flatMap(block => {
    if (block.type === 'IMAGE') return [{ type: 'lectureImage', attrs: { media: block.media, src: block.media_url || (block.media ? `/api/v1/media/${block.media}/` : ''), caption: block.content, alt: String(block.config.alt ?? ''), width: block.config.width ?? 'wide', uploadId: null } }]
    if (block.type === 'VIDEO') return [{ type: 'lectureUploadedVideo', attrs: { media: block.media, title: block.content } }]
    const nodes = parseLessonContent(block.content).content ?? []
    return nodes.map(node => block.config.align && ['paragraph', 'heading'].includes(node.type ?? '')
      ? { ...node, attrs: { ...node.attrs, textAlign: block.config.align } } : node)
  })
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] }
}

export function documentToBlocks(document: JSONContent): Block[] {
  const blocks: Block[] = []
  let content: JSONContent[] = []
  const flush = () => {
    if (content.length) blocks.push({ type: 'TEXT', position: blocks.length, content: JSON.stringify({ type: 'doc', content }), media: null, config: {} })
    content = []
  }
  for (const node of document.content ?? []) {
    if (node.type === 'lectureImage') {
      flush()
      if (node.attrs?.media) blocks.push({ type: 'IMAGE', position: blocks.length, content: String(node.attrs.caption ?? ''), media: Number(node.attrs.media), media_url: `/api/v1/media/${node.attrs.media}/`, config: { alt: node.attrs.alt ?? '', width: node.attrs.width ?? 'wide' } })
    } else if (node.type === 'lectureUploadedVideo') {
      flush()
      const media = node.attrs?.media
      if (typeof media === 'number' && Number.isSafeInteger(media) && media > 0) {
        blocks.push({ type: 'VIDEO', position: blocks.length, content: String(node.attrs?.title ?? ''), media, media_url: uploadedVideoUrl(media), config: {} })
      }
    } else {
      // Preserve the API's per-block size limit for long documents.
      if (content.length && JSON.stringify({ type: 'doc', content: [...content, node] }).length > 45000) flush()
      content.push(node)
    }
  }
  flush()
  return blocks
}

