type Block = { type: 'paragraph' | 'heading'; text: string } | { type: 'list'; items: string[] }

// GitHub releases follow .github/RELEASE_TEMPLATE.md. Some omit the change
// heading or use a single language. Keep upgrade warnings after the downloads.
export function releaseNotes(body: string | undefined, language: string): Block[] {
  if (!body) return []
  const zh: Block[] = [], en: Block[] = [], plain: Block[] = []
  let section = plain
  let downloads = false
  for (const raw of body.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const heading = /^#{1,6}\s+(.+)$/.exec(line)?.[1]
    if (heading) {
      downloads = /^(下载(?:与安装)?|downloads?(?: and install)?)$/i.test(heading)
      if (heading === '中文') section = zh
      else if (/^English$/i.test(heading)) section = en
      else if (!downloads && !/^(TokenTier v[\d.]+|更新内容|what['’]s new)$/i.test(heading)) {
        section.push({ type: 'heading', text: heading })
      }
      continue
    }
    if (downloads) continue
    // Only display link labels. External navigation stays with the GitHub button.
    const text = line.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    const item = /^[-*+]\s+(.+)$/.exec(text)
    if (item) {
      const last = section.at(-1)
      if (last?.type === 'list') last.items.push(item[1])
      else section.push({ type: 'list', items: [item[1]] })
    } else if (text) {
      section.push({ type: 'paragraph', text })
    }
  }
  const [first, fallback] = language.startsWith('zh') ? [zh, en] : [en, zh]
  return first.length ? first : fallback.length ? fallback : plain
}
