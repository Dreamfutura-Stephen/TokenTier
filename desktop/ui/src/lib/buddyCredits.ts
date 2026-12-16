// Only text the user explicitly pastes. Never read the clipboard, store the text, or
// mix this one-off observation with live subscription windows or billing history.
export function pastedCredits(text: string): number | undefined {
  if (!text || text.length > 4096) return
  const labels = [...text.matchAll(/^[ \t]*(?:积分余额|積分餘額|可用积分|可用積分|剩余积分|剩餘積分|积分剩余|積分剩餘|credits? balance|credits? remaining|available credits?)\s*[:：]?\s*/gim)]
  if (labels.length !== 1) return
  const balance = text.slice(labels[0].index + labels[0][0].length).split(/[\r\n]/, 1)[0].trim()
  const number = /^((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,4})?)\s*(?:积分|積分|credits?)?$/i.exec(balance)
  if (!number) return
  const value = Number(number[1].replaceAll(',', ''))
  return value <= Number.MAX_SAFE_INTEGER / 10000 ? value : undefined
}
