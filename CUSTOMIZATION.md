# 改造说明

本仓库基于 DeepSeek Harness 的 superagent bundle 改造而来，用于一个多仓库 monorepo 团队的日常交付。MIT 许可，`LICENSE` 与其版权声明保留原样。

改造动机：上游的设计刻意少说话（只有"有结果"或"要人决策"时才开口）。实际运行下来发现，这个策略在团队协作场景里会带来三个问题——发出去的消息石沉大海、长任务跑到一半没人知道还在跑、想叫停只能去面板上点。另外上游没有多 agent 组队的规则，执行层遇到跨文件的活只能一个人硬扛。

改造分六组，全部代码改动汇总在 [`patches/customization.patch`](patches/customization.patch)（407 行，10 个文件）。

## 一、静默请求的回执

**原版行为**：一条明确消息如果判定不需要开工，什么都不会发生。发言的人无法区分"机器人没看见"和"看过了但不需要做"。

**改法**（`src/core/evals.ts`）：决策结束时如果没有开单，并且强度是明确请求，回一句短话。

- 超时 → "这条我没处理成：研判超时了（模型那边慢）。再发一次，或稍等一会儿叫我。"
- 配置刚改 → "配置刚改过，这条还在重新判断。要我处理就再说一次。"
- 其他 → "这条我没处理成。再发一次试试。"
- 没有动作可做 → 私聊 "在。这条我没看出要做什么，要干活直接说就行。"，群里 "在，这条我没看出要做什么。"

只回明确请求，推断出来的候选（比如没 @ 机器人的群消息）保持沉默，否则群里会很吵。

消息 id 由 Trigger 派生（`key('receipt', trigger.id)`），所以重试不会重复发。

开关：`AQUARIUM_SILENT_RECEIPTS=off` 恢复上游的完全静默行为。

## 二、长任务的"还在跑"提示

**原版行为**：worker 干活期间不发声，这是设计意图。但如果一条追问进来，而 worker 正在跑一个十分钟的编译，这个人会以为消息丢了。

**改法**（`src/app/runtime.ts` + `src/app/passes.ts`）：每 30 秒检查一遍运行中的工单，发现有等待中的消息、且 worker 已静默超过 5 分钟，就发一条"还在跑"。

限制条件写在代码里：一个 assignment 对同一批等待消息只提醒一次，重复追问不会增加新的打扰对象。

## 三、飞书命令直接处理

**原版行为**：人发的任何消息都走 Trigger → Eval → Ticket 流程，包括 `/停 xxx` 这种纯运维命令。

**改法**（`src/sources/feishu-loops.ts`）：收到消息先过一遍命令解析，命中就在 Source 层直接答复并返回，不进后续流程。

配套改动（`src/app/source-context.ts` + `src/sources/host.ts`）：把 `stopTicket` 暴露给 Source 层，让命令真的能停掉工单和它的 assignment。

支持的命令和匹配规则见 `src/sources/feishu-commands.ts`。关键词匹配到多张或零张工单时会明确说明看到了哪几张，不会静默失败。

## 四、agent 账号发言的判定

**原版行为**：只要消息作者是 agent 账号（`item.user.login` 等于部署账号），一律跳过。出发点是避免自己回复自己形成循环。

**问题**：如果人用同一个账号手工发消息（很常见，尤其凭据共用的环境），这些消息会被当成自己的回复吞掉。

**改法**（`src/sources/github.ts` + `src/sources/github-trigger.ts`）：把判定从"作者是 agent"收紧为"作者是 agent **且**正文带 agent 标记"。

标记有两个，任一命中即视为 agent 自己产生的文本：

- `<!-- aquarium:` —— 机器可读的注释标记
- `This is by an automated agent, not a human.` —— 提示词要求每条 GitHub 发言都带的首行

这样人工用同一账号发的消息能正常进入闸门，agent 自己的发言仍然被过滤。

## 五、多 agent 组队规则

**原版行为**：`prompts/work.md` 里没有组队约定，执行层遇到跨文件的活只能单干。

**改法**：在 `prompts/work.md` 末尾追加 Team 段：

> An assignment that spans several files, or whose correctness cannot be judged from the diff alone, is Team work: record the plan on the shared task board, spawn a reviewer with the diff and the checks to re-run, and wait for it before reporting ready.
>
> The reviewer reads the diff and runs the checks itself; restating the Lead summary is not a review, and a passing claim without its own evidence is not acceptance.
>
> Keep the team minimal: one reviewer for a localized change, add an investigator only when locating the code is itself uncertain.
>
> A single-file edit with a passing check needs no teammate.

规则本身不带代码，靠现有工具（`todo_write`、`subagent`、`orchestrator_report`）实现。派生出来的角色拿不到工单历史，只有 diff 和检查命令，所以必须自己跑一遍才能给出结论。

## 六、知识入库脚本

`scripts/ingest-knowledge-skills.mjs` 把一份大 markdown 按行区间切成多个 skill，并生成 `PUT /orchestrator/api/prompts` 的请求体。

关键约束：自定义 skill 的 description 取正文前 120 字符（`src/app/sessions.ts`），所以每一段开头必须先写"什么时候该用我"，否则模型无法路由到这个 skill。

用法：

```bash
node scripts/ingest-knowledge-skills.mjs knowledge.md /tmp/prompts-baseline.json
```

`prompts-baseline.json` 是最近一次 `GET /orchestrator/api/prompts` 的完整响应，里面的 `current.revision` 会作为 `baseRevision`，对不上就返回 409。

修改生效时机是 `next-request`：各 Session 在下一次模型调用时才切到新 revision。

## 七、断点续做

**原行为**：worker 每轮结束只写一句 summary。下一轮 Assignment 启动时，它手上只有工单范围和这个 Session 被压缩过的历史。续接次数一多，前面试过什么、为什么不通，基本靠模型自己从摘要里回忆。

实测数据：40 张工单里 26 张跑过 2 轮以上，最多的一张跑了 19 轮。这类工单的共同点是每轮都要重新摸一遍环境。

**改法**：给工单加一个 checkpoint，由 worker 自己写，跨 Assignment 存活。

- `orchestrator_report` 新增可选参数 `checkpoint`（不超过 1500 字）：做到哪了、下一步是什么、哪条路试过不通
- 写入 `Ticket.checkpoint`，带时间和写入它的 Assignment id
- 新一轮 Assignment 启动时，第一句话就带上它，worker 先读再动手
- `prompts/work.md` 相应要求：一轮结束还有活，就写 checkpoint

和原有机制的分工：compaction 负责压掉旧历史，checkpoint 负责保留"这活现在到哪一步"。前者是被动的，由长度触发；后者是主动的，由 worker 判断。

涉及文件：

| 文件 | 改动 |
|---|---|
| `src/core/model.ts` | `Ticket.checkpoint` 字段 |
| `src/core/assignments.ts` | 报告中带 checkpoint 时落库 |
| `src/app/tools/executor.ts` | 工具参数与传递 |
| `src/executor/harness.ts` | 注入新一轮的首条消息 |
| `prompts/work.md` | worker 写入时机 |
| `tests/core-engine.spec.ts` | 跨 Assignment 保留、无 checkpoint 不覆盖 |

## 八、长尾工单回收

**原行为**：工单只有两个出口——人叫停，或者工作自然结束。worker 报完 idle 之后工单就一直开着，没有超时机制。

实测：最长一单开了 10114 分钟（7 天），另有 8515、8099 分钟的两单。这些实际上已经没人管了，但和正在进行的工单混在同一个列表里，让列表失去意义。

**改法**：每 10 分钟扫一次，同时满足四个条件的工单自动结束为 `dropped`：

- 没有运行中的 Assignment
- 没有等待人回答的问题
- 不是 `blocked` / `failed` 等人处理的状态
- 距最后一次变更超过 14 天

结束方式与 worker 自己报 `dropped` 一致：不发消息，工单线程上后续有人说话仍然可以唤醒它。原因记为 `stale`，在面板上能看到。

阈值 14 天写在 `src/app/runtime.ts` 的 `STALE_MS`。取这个数是因为它要长过一个人正常的中断周期，又不至于让"打开工单列表"变成没有意义的事。

涉及文件：

| 文件 | 改动 |
|---|---|
| `src/core/tickets.ts` | `expire`，以 dropped 结束并记原因 |
| `src/core/engine.ts` | `expireTicket` |
| `src/app/runtime.ts` | `reapStale` 判定 |
| `src/app/passes.ts` | 每十分钟调度一次 |
| `tests/core-engine.spec.ts` | 过期结束与不额外发消息 |

## 九、准入漏斗

**背景**：实测 327 次决策里 314 次是丢弃，其中 `not_a_member` 占 105 次。这些人一直在群里 @ 机器人，但不在白名单里，消息就静默消失了。他们大概率以为机器人坏了，而运维那边看到的只有"机器人很少被叫到"。

**改法**：`scripts/aquarium-tasks` 加 `--blocked` 模式，直接读状态库，不经过服务：

```bash
./scripts/aquarium-tasks --blocked      # 近 7 天
./scripts/aquarium-tasks --blocked 30   # 近 30 天
```

输出三块：决策总数与放行/丢弃比、按原因码分组的丢弃统计、被白名单挡住的人按次数排序。每行带上这个人最近发的一条消息，方便认出是谁、判断该不该放进来。

实际跑近 7 天的数据：216 次决策，放行 13 次，`not_a_member` 75 次，涉及 9 个人，最多的一个被挡了 28 次，还有一条带着 @ 的请求。准入表和真实使用情况已经有偏差了。

**不做成面板的原因**：这类数据看一次就够，看完要么加人进白名单、要么调整准入表，之后几个月不会再翻。为它加一个视图、一套接口和对应的测试不划算。CLI 够用，也方便放进定期巡检。

## 十、默认不连代码平台

**现状**：bundle 原来默认启用 GitHub Source。这个部署只用飞书，但 GitHub 那块每次启动都会加载，日志里固定留一行 `pending (waiting for service: orchestrator)`。它一条触发都没产生过（537 条全部来自飞书），但每次动 Source 接口都要同步改它，测试也得跟着跑。

**改法**：bundle 层把 `aquarium-github` 也设成 `disabled: true`，和飞书对齐——开箱什么都不连，要用哪个在 profile 里显式打开。示例配置里给出了两边的启用写法。

**为什么不直接删**：删 901 行是可逆的，git 里有历史。但以后再接 GitLab 或别的代码平台，得从零写一个 Source。隔离的成本是一行配置，删除的成本是重写。等确定不要了再删，不急于这一时。

真要彻底移除时的范围：

- `src/sources/github.ts`、`github-trigger.ts`、`github-read.ts`、`github-pull.ts`、`github-channel.ts` 五个文件
- `src/app/` 里引用 PR 读取和 PR 认领的代码
- `deployment.ts` 的 github 配置段与校验
- `tests/` 下对应的 spec 文件
- bundle 配置里的 `aquarium-github` 条目

## 升级到新的包名

换包名要过两关，都有同样的坏特性：**外表正常，只有消息静默丢失**。

### 第一关：生成的 worker 文件

`worker-bin/` 下的 shim 和 `worker-gitconfig` 每次启动都会重写，文件头带一行 `# Written by <包名> on every start; edits are lost.`。setup 只认当前包名和三个历史名（`dsh-tag`、`dsh-go`、`dsh-freelancer`），其它一律当外来文件，拒绝启动。

换包名后第一次启动会看到：

```
worker-bin/gh was not written by aquarium; move it, or choose another state directory.
```

这时候整个 runtime 是停的——端口还在监听，但 setup 没通过，所有 Source 都不工作。

处理办法是删掉这两个生成物再重启：

```bash
rm -rf "$STATE_DIR/worker-bin"/* "$STATE_DIR/worker-gitconfig"
```

都是启动时重写的纯生成物，不含状态，删了不影响工单和会话。

### 第二关：已有 Session 记的 preset id

Session 会记住创建它的 agent preset（`dsh-superagent-router` 这种带包名的 id）。改名后 id 对不上，恢复失败：

```
aquarium (aquarium): RemoteError: resume failed for session "orchestrator-...":
  RemoteError: Unknown agent preset: dsh-superagent-router
aquarium-feishu (aquarium/feishu-watch): pending (waiting for service: orchestrator)
```

注意后一行：Source 只是"等 orchestrator"，看起来像加载顺序问题，实际是 orchestrator 没起来。这时候消息一条都进不来，进程和端口却完全正常。

dsh 没有改已有 Session preset 的接口，重建 Session 又会丢历史，所以直接改状态文件：

```bash
cd ~/.dsh/storages/session_projcache/sessions
cp -a . /tmp/sessions-bak-$(date +%H%M%S)
sed -i 's/"val": "dsh-superagent-router"/"val": "aquarium-router"/g' *.json
sed -i 's/"val": "dsh-superagent-worker"/"val": "aquarium-worker"/g' *.json
```

改完重启。Session 标题里的旧包名无所谓，不影响功能。

**顺序很重要**：先停服务再改，改完立刻确认值变了，然后启动。服务在跑时改，运行中的进程会在某个时刻把内存里的旧值写回磁盘，改动静默失效，症状和没改一样。笔者就因此复发过一次：第一次改完正常跑了四小时，一次重启后旧值又回来了。

### 第三关：外部脚本读的环境变量

工单环境变量的前缀跟着包名走，改名后从 `DSH_SUPERAGENT_DIR` 变成 `AQUARIUM_DIR`（`NAME`、`TICKET` 同理）。部署方自己的 `executor.prepare` 脚本、worktree 工具、skill 常常读的是旧名字。

表现是工单创建成功、worker 起不来：

```
worker 16:06 报(failed): Error: The prepare command failed: ERROR: DSH_SUPERAGENT_DIR is not set
```

工单停在 `pending`，消息堆在 `undelivered` 里，人看不到任何回复。

改法是让脚本两个名字都认，`AQUARIUM_*` 优先：

```python
ticket_dir = (os.environ.get("AQUARIUM_DIR") or os.environ.get("DSH_SUPERAGENT_DIR") or "").strip()
```

改完之后手动验一次，别等服务去试：

```bash
AQUARIUM_DIR=<ticket dir> AQUARIUM_NAME=<name> AQUARIUM_TICKET=<id> <prepare 命令>
```

**还要注意一个时间陷阱**：修好脚本后，卡住的工单不会自己恢复。它停在"等人"状态，判据是"最新报告之后没有人的消息"。如果引起失败的那条消息比报告早了几百毫秒，系统就认为还没人管它。这时候再发一条消息即可，积压的消息会一起投递。

### 怎么确认这次真的好了

看飞书的轮询游标，这是唯一可靠的判据：

```bash
# 启动后应该跳到当前时间，之后有新消息才推进
sqlite3 "$STATE_DIR/orchestrator.sqlite" \
  "select key, value from kv where key like 'feishu-history:%'"
```

停在旧时间说明 Source 没在轮询。进程、端口、日志都看不出来这个。

## 应用补丁

补丁以改动前的版本为基准，路径带 `a/` `b/` 前缀：

```bash
git apply --check patches/customization.patch   # 先试
git apply patches/customization.patch
```

注意补丁只包含代码改动。运行时配置（profile patch、环境变量、worker 基础镜像）不在其中，见 `docs/006-deployment.md` 和 `examples/profile.cordis.patch.yml`。

## 与上游的差异范围

| 文件 | 改动性质 |
|---|---|
| `src/core/evals.ts` | 新增静默回执 |
| `src/core/model.ts` | `Ticket.checkpoint` 字段 |
| `src/core/assignments.ts` | 报告落 checkpoint |
| `src/core/tickets.ts` | `expire`，按 dropped 结束陈旧工单 |
| `src/core/engine.ts` | `expireTicket` |
| `src/app/runtime.ts` | 新增 nudgeStalled、reapStale |
| `src/app/passes.ts` | 调度 nudge 与回收检查 |
| `src/app/source-context.ts` | 暴露 stopTicket |
| `src/app/tools/executor.ts` | 报告工具加 checkpoint 参数 |
| `src/executor/harness.ts` | 新一轮注入 checkpoint |
| `src/sources/host.ts` | 接口加 stop |
| `src/sources/feishu-loops.ts` | 命令前置处理 |
| `src/sources/github.ts` | 收紧 agent 发言判定 |
| `src/sources/github-trigger.ts` | 同上 |
| `prompts/work.md` | 追加 Team 段与 checkpoint 要求 |
| `scripts/aquarium` | 运维 CLI 调整 |
| `scripts/aquarium-tasks` | 增加 `--blocked` 准入漏斗 |
| `tests/core-engine.spec.ts` | 覆盖 checkpoint 生命周期 |

其余文件和上游一致。

## 运行时配置

代码里的标识要和部署配置一致，否则插件不加载，参数也不生效。

**插件 id。** profile 下的 `cordis.patch.yml` 按 id 给插件传参：

```yaml
- id: aquarium
  config:
    stateDir: /path/to/state
- id: aquarium-feishu
  disabled: false
```

`stateDir` 指向状态目录，工单、触发、会话数据都在里面，和代码里的命名无关。

**依赖键名。** profile 目录的 `package.json` 里，link 依赖的键名要和包名一致：

```json
{ "dependencies": { "aquarium": "link:/home/me/aquarium" } }
```

**环境变量。** 统一用 `AQUARIUM_` 前缀，覆盖代码平台账号、仓库名、飞书 bot、静默回执开关等。代码里没有旧前缀的兼容回退，写错会被直接忽略。

**worker 侧引用。** prepare 命令、`AGENTS.md`、运维脚本里引用包路径和变量名的地方要和上面一致。session 名 `worker-<ticket id>` 与命名无关，不需要动。

**生效时机。** 插件 id 在进程启动时加载，改完要重启。
