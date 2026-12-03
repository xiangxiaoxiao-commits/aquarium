import { describe, expect, it } from 'vitest'
import { candidateCard, type LinkHost } from '../src/app/links.ts'
import type { Candidate, Trigger } from '../src/core/index.ts'

const trigger = (actorId: string): Trigger => ({
  id: 't1', source: 'feishu', human: true, at: '2026-11-23T00:00:00.000Z', text: '这个指标怎么算的',
  url: 'https://example.feishu.cn/docx/x', actor: { source: 'feishu', id: actorId },
  threads: [{ source: 'feishu', id: 'oc_1' }], meta: {},
} as unknown as Trigger)

const candidate = (each: Trigger): Candidate => ({ evalId: 'e1', thread: { key: 'feishu:oc_1' }, triggers: [each],
  strength: 'explicit', tickets: [] } as unknown as Candidate)

const host = (allowed: string[]): LinkHost => ({
  store: {
    settings: () => ({ policy: { sources: { feishu: { allowed: allowed.map(id => ({ id })) } } }, eval: { mode: 'observe' } }),
    triggers: { disposition: () => undefined },
    threads: { get: () => undefined },
    tickets: { get: () => undefined },
  } as unknown as LinkHost['store'],
  links: { get: () => undefined, set: () => {} } as unknown as LinkHost['links'],
  commands: {} as LinkHost['commands'],
  sources: { repliesTo: () => undefined, find: () => ({ threads: [] }) } as unknown as LinkHost['sources'],
  lifetime: new AbortController().signal,
})

describe('candidate card sender role', () => {
  it('marks a sender outside the allow-list as a guest, whose worker is read-only', async () => {
    const card = await candidateCard(host(['ou_owner']), candidate(trigger('ou_stranger')))
    expect(card.sender_role).toBe('guest')
  })
  it('leaves the operator unmarked, so routing reads the card as usual', async () => {
    const card = await candidateCard(host(['ou_owner']), candidate(trigger('ou_owner')))
    expect(card).not.toHaveProperty('sender_role')
  })
  it('marks nobody as a guest when the allow-list is empty, matching the permission fallback', async () => {
    const card = await candidateCard(host([]), candidate(trigger('ou_stranger')))
    expect(card).not.toHaveProperty('sender_role')
  })
})
