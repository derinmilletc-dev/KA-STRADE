// Kais AI yanıtını okunur bloklara ayırır: paragraf, madde listesi, numaralı liste. Kalın yazı (**...**) çizimde işlenir.
export type TextBlock =
  | {type: 'p'; lines: string[]}
  | {type: 'ul' | 'ol'; items: string[]}

const BULLET = /^\s*[-•*]\s+(.*)$/
const NUMBER = /^\s*\d{1,2}[.)]\s+(.*)$/

export function textBlocks(content: string): TextBlock[] {
  const blocks: TextBlock[] = []
  for (const raw of String(content ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd()
    if (!line.trim()) { blocks.push({type: 'p', lines: []}); continue }
    const bullet = BULLET.exec(line)
    const number = bullet ? null : NUMBER.exec(line)
    const kind = bullet ? 'ul' : number ? 'ol' : 'p'
    const text = (bullet ?? number)?.[1] ?? line
    const last = blocks[blocks.length - 1]
    if (kind === 'p') {
      if (last?.type === 'p' && last.lines.length) last.lines.push(text)
      else if (last?.type === 'p') last.lines.push(text)
      else blocks.push({type: 'p', lines: [text]})
    } else if (last?.type === kind) last.items.push(text)
    else blocks.push({type: kind, items: [text]})
  }
  return blocks.filter(block => block.type === 'p' ? block.lines.length > 0 : block.items.length > 0)
}
