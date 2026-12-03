/** The commands a person sends the bot directly: what it is working on, and closing a ticket. */
import { key, type Ticket, type Trigger } from '../core/index.ts'
import type { SourceContext } from './host.ts'

/** Whole-message words asking what the bot is working on. */
const ASKS = new Set(['/状态', '/status', '/进度', '/在干嘛', '/在干什么', '/忙吗'])
/** `/停 <关键词>` and `/关闭 <关键词>`: ends the open ticket whose title holds the keyword, when exactly one does. */
const STOPS = /^\/(?:停|关闭|stop|close)\s*(.*)$/i

const title = (ticket: Ticket): string => ticket.title.replace(/\s+/g, ' ').trim()
const minutes = (iso: string): number => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000))
const spell = (count: number): string => count < 1 ? '不到 1 分钟' : count < 60 ? `${count} 分钟` : `${Math.floor(count / 60)} 小时 ${count % 60} 分`
const clip = (text: string, width: number): string => [...text].length > width ? [...text].slice(0, width).join('') + '…' : text

/** What the bot is doing right now: one line per open ticket, with its worker's latest word. */
function statusText(ctx: SourceContext): string {
  const open = ctx.tickets.open()
  if (!open.length) return '现在没有在跑的活。最近一次任务结束的消息就在上面，要接着干直接说就行。'
  const lines = open.slice(0, 6).map(ticket => {
    const assignment = ticket.assignments?.at(-1)
    const state = !assignment ? ' · 还没启动' : assignment.state === 'running' ? '' : ` · 已 ${assignment.state}`
    const report = assignment?.report?.summary ? ` · 最新：${clip(assignment.report.summary, 36)}` : ''
    return `· ${clip(title(ticket), 24)} · 跑了 ${spell(minutes(ticket.createdAt))}${state}${report}`
  })
  const more = open.length > 6 ? `\n…另有 ${open.length - 6} 单` : ''
  return `在跑 ${open.length} 单：\n${lines.join('\n')}${more}`
}

/**
 * Ends the one open ticket the keyword picks out. A keyword that matches none or several stops nothing, and says which
 * tickets it saw, so closing the wrong work takes a second deliberate message rather than one loose word.
 */
function stopText(ctx: SourceContext, keyword: string): string {
  const open = ctx.tickets.open()
  if (!open.length) return '现在没有在跑的活，没有可停的。'
  const hits = keyword ? open.filter(ticket => title(ticket).includes(keyword)) : open
  if (!hits.length) return `没有标题含「${keyword}」的在跑工单。现在在跑：${open.map(ticket => clip(title(ticket), 16)).join('、')}`
  if (hits.length > 1) return `匹配到 ${hits.length} 单，说具体点再停一次：${hits.map(ticket => clip(title(ticket), 18)).join('、')}`
  const ticket = hits[0]!
  const took = spell(minutes(ticket.createdAt))
  ctx.tickets.stop(ticket.id, 'Stopped by a person in Feishu')
  return `已关闭「${clip(title(ticket), 24)}」（跑了 ${took}）。`
}

/**
 * Answers a person's command in place: reading state and stopping a ticket are the bot's own housekeeping, not work to
 * assess, so no Trigger, Eval or Ticket is made and nothing is spent. Returns whether the message was such a command.
 */
export async function answerCommand(ctx: SourceContext, trigger: Trigger): Promise<boolean> {
  if (!trigger.human || !trigger.channel) return false
  const text = String(trigger.text ?? '').replace(/@\S+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!text) return false
  const stops = STOPS.exec(text)
  const asks = ASKS.has(text.toLowerCase())
  if (!asks && !stops) return false
  ctx.notify({ id: key('command', trigger.id), channel: trigger.channel, kind: 'reply',
    text: asks ? statusText(ctx) : stopText(ctx, (stops![1] ?? '').trim()) })
  return true
}
