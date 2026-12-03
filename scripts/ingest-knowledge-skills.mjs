// 把一份大 markdown 按行区间切成多个 dsh-superagent skill 文本，并生成 PUT /api/prompts 的请求体。
//
// 背景约束：自定义 skill 的 description 取正文前 120 字符（见 src/app/sessions.ts），
// 所以每一段开头必须先写"什么时候该用我"，否则模型无法把这个 skill 路由进来。
//
// 用法：
//   node scripts/ingest-knowledge-skills.mjs <source.md> [prompts-baseline.json]
//
//   prompts-baseline.json 是最近一次 GET /orchestrator/api/prompts 的完整响应，
//   里面要有 current.config 和 revision；缺省时读 /tmp/prompts-r1.json。

import { readFileSync, writeFileSync } from 'node:fs'

const [srcPath, baselinePath = '/tmp/prompts-r1.json'] = process.argv.slice(2)
if (!srcPath) {
  console.error('usage: node scripts/ingest-knowledge-skills.mjs <source.md> [prompts-baseline.json]')
  process.exit(1)
}

const lines = readFileSync(srcPath, 'utf8').split('\n')

// 每段的免责说明。知识来自历史对话或人工记录时，要提醒使用者这是记录而非代码事实。
const HEADER = `来源与可信度：以下条目来自历史对话与人工记录，是当时的结论，不是代码本身。
涉及具体实现时以仓库代码为准，早期结论可能已经过时。回答时要说清这是记录而非当前代码事实。`

const clean = text => text.split('\n')
  .filter(line => !(/search_knowledge|get_entity|结果已截断/.test(line)))
  .join('\n')
  .replace(/\n{3,}/g, '\n\n')
  .replace(/^(\s*---\s*)$/gm, '')
  .trim()

const slice = (from, to) => clean(lines.slice(from - 1, to).join('\n'))

// 切分表：name 是 skill 注册名，lead 是"什么时候用我"，from/to 是源文件的 1-based 行号。
// 改源文档结构后，这里的行号要同步调整。
const SKILLS = [
  {
    name: 'project-overview',
    lead: '项目整体定位与边界：涉及项目是什么、服务于谁、与上下游的关系、环境与版本约定时加载。',
    from: 1, to: 80,
  },
  {
    name: 'project-services',
    lead: '服务清单与职责划分：涉及某个服务负责什么、部署在哪里、与其他服务如何交互时加载。',
    from: 81, to: 200,
  },
  {
    name: 'project-conventions',
    lead: '开发约定：分支命名、DDL 变更、发布流程、告警处理、交付物格式，改代码或提交前加载。',
    from: 201, to: 360,
  },
  {
    name: 'project-config',
    lead: '配置中心与部署参数：涉及配置项来源、环境差异、镜像版本对齐、配置排查时加载。',
    from: 361, to: 480,
  },
]

const out = {}
for (const s of SKILLS) {
  const text = `${s.lead}\n\n${HEADER}\n\n${slice(s.from, s.to)}`
  out[s.name] = text
  const desc = text.replace(/\s+/g, ' ').slice(0, 120)
  process.stdout.write(`${s.name}\n  字节 ${Buffer.byteLength(text, 'utf8')}\tlead ${s.lead.length} 字\n  desc → ${desc}\n\n`)
}

const base = JSON.parse(readFileSync(baselinePath, 'utf8'))
const payload = {
  config: { ...base.current.config, skills: out },
  baseRevision: base.current.revision ?? 1,
}
writeFileSync('/tmp/put-prompts.json', JSON.stringify(payload))
process.stdout.write(`PUT body: ${Buffer.byteLength(JSON.stringify(payload), 'utf8')} 字节 -> /tmp/put-prompts.json\n`)
