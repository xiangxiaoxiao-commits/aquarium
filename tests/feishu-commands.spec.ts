import { describe, expect, it } from 'vitest'
import type { OutboundMessage, Ticket, Trigger } from '../src/core/index.ts'
import { answerCommand } from '../src/sources/feishu-commands.ts'
import type { SourceContext } from '../src/sources/host.ts'

const ticket = (id: string, title: string, minutesAgo = 5): Ticket => ({
  id, title, createdAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  assignments: [{ id: `${id}-a`, state: 'running' }],
} as unknown as Ticket)

const trigger = (text: string, human = true): Trigger => ({ id: `t-${text}`, source: 'feishu', human, text,
  channel: { source: 'feishu', thread: 'feishu:chat', address: {} }, threads: [], meta: {}, at: '' } as unknown as Trigger)

function context(open: Ticket[]) {
  const sent: OutboundMessage[] = []
  const stopped: [string, string | undefined][] = []
  const ctx = {
    tickets: { open: () => open, stop: (id: string, reason?: string) => { stopped.push([id, reason]) } },
    notify: (message: OutboundMessage) => { sent.push(message) },
  } as unknown as SourceContext
  return { ctx, sent, stopped }
}

describe('feishu commands', () => {
  it('answers /状态 with what is running and how long it has run', async () => {
    const { ctx, sent } = context([ticket('a', '梳理指标字典', 20), ticket('b', '优化述职 PPT', 90)])
    expect(await answerCommand(ctx, trigger('/状态'))).toBe(true)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toContain('在跑 2 单')
    expect(sent[0]!.text).toContain('梳理指标字典')
    expect(sent[0]!.text).toContain('20 分钟')
    expect(sent[0]!.text).toContain('1 小时 30 分')
  })
  it('answers /状态 when idle instead of going quiet', async () => {
    const { ctx, sent } = context([])
    expect(await answerCommand(ctx, trigger('/进度'))).toBe(true)
    expect(sent[0]!.text).toContain('没有在跑的活')
  })
  it('stops the one ticket a keyword picks out', async () => {
    const { ctx, sent, stopped } = context([ticket('a', '梳理指标字典', 16), ticket('b', '优化述职 PPT', 90)])
    expect(await answerCommand(ctx, trigger('/停 指标'))).toBe(true)
    expect(stopped).toEqual([['a', 'Stopped by a person in Feishu']])
    expect(sent[0]!.text).toContain('已关闭')
    expect(sent[0]!.text).toContain('梳理指标字典')
  })
  it('stops nothing when a keyword matches several or none, and says which tickets it saw', async () => {
    const both = context([ticket('a', '改 PPT 第 8 页'), ticket('b', '改 PPT 第 9 页')])
    await answerCommand(both.ctx, trigger('/停 PPT'))
    expect(both.stopped).toEqual([])
    expect(both.sent[0]!.text).toContain('匹配到 2 单')

    const none = context([ticket('a', '梳理指标字典')])
    await answerCommand(none.ctx, trigger('/停 报销系统'))
    expect(none.stopped).toEqual([])
    expect(none.sent[0]!.text).toContain('没有标题含「报销系统」')
    expect(none.sent[0]!.text).toContain('梳理指标字典')
  })
  it('stops the only open ticket for a bare /停, and nothing when none runs', async () => {
    const one = context([ticket('a', '梳理指标字典')])
    await answerCommand(one.ctx, trigger('/停'))
    expect(one.stopped.map(([id]) => id)).toEqual(['a'])

    const idle = context([])
    await answerCommand(idle.ctx, trigger('/停'))
    expect(idle.stopped).toEqual([])
    expect(idle.sent[0]!.text).toContain('没有可停的')
  })
  it('leaves ordinary messages and bot messages alone', async () => {
    const { ctx, sent } = context([ticket('a', '梳理指标字典')])
    expect(await answerCommand(ctx, trigger('帮我改一下这个页面'))).toBe(false)
    expect(await answerCommand(ctx, trigger('/状态', false))).toBe(false)
    expect(sent).toEqual([])
  })
  it('strips a mention before matching, so @bot /状态 works', async () => {
    const { ctx, sent } = context([ticket('a', '梳理指标字典')])
    expect(await answerCommand(ctx, trigger('@_user_1 /状态'))).toBe(true)
    expect(sent[0]!.text).toContain('在跑 1 单')
  })
})
