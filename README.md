# aquarium

简体中文 | [English](README.en.md)

常驻在服务器上的编码智能体。人在飞书里说一句需求，它判断该不该接、开一张工单、在独立目录里做完，然后回到原来的会话交付结果。判断、执行、复核分给三个不同的 agent，各自的能力边界由配置固定，不靠提示词约束。

改造版，在上游基础上补了反馈闭环、断点续做、陈单回收和组队规则，逐条见 [CUSTOMIZATION.md](CUSTOMIZATION.md)。

> 研究原型，不是生产级软件，也不是 DeepSeek 官方产品。放到自己的环境之前请先审查。上游代码由 DeepSeek Harness 团队开发，MIT 许可，`LICENSE` 保留原样。

## 怎么分工

| 层 | 职责 | 能力边界 |
|---|---|---|
| 调度 | 判断接不接、挂到哪张工单、何时停止 | 只读。工具表里没有写入和派生子 agent |
| 执行 | 读上下文、定方案、改代码、验证、提交 | 读写文件、跑命令、派生子 agent |
| 派生 | 复核改动、定位代码 | 不能再派生，不能直接找人 |

调度层写不了代码这件事写在 `cordis.patch.yml` 里，不是靠提示词劝。执行层遇到跨多个文件、或正确性没法只看 diff 的活，会派一个 reviewer，要求它自己读 diff、自己跑检查。

## 一张工单怎么走

```
飞书消息 → 闸门（白名单 + 准入表）→ 调度决定 → 工单 → 独立目录 + 独立分支
                                                        ↓
                                   执行 → 报告 → 回到原会话
```

工单有八种状态，带 `person` 前缀的表示卡在人这里，是唯一会主动打扰人的情况。人的一条消息就能释放阻塞的工单，不需要重启或点重试。

并发按槽位分配，配置上限之外固定多留一个位置给人。批任务占满时，人的消息仍然插得进来。

## 跑了什么

一个多月，40 张工单。类型比预想的散：

- 代码类：修改库表外键、打包客户代码、编写适配器
- 核查类：环境漏洞、修复验证、配置核对
- 文档类：SOW 审阅重排、部署手册、架构图
- 查询类：规则查询、指标字典
- 交付类：交付表、权限授予

真正写代码的约占三分之一。主要价值在处理那些有明确交付物、需要查资料、需要跨系统核对的活。这类活单件不难，难在数量多、要跟进、要确认没做错。

## 补了什么

上游的设计刻意少说话，只有"有结果"或"要人决策"时才开口。实际跑下来发现三个盲区；另外多轮续接会丢上下文，长期运行会攒下一堆没人管的工单。

| 改动 | 解决的问题 | 怎么用 |
|---|---|---|
| 静默回执 | 消息发出去石沉大海，分不清"没看见"和"不需要做" | 自动；`AQUARIUM_SILENT_RECEIPTS=off` 可关闭 |
| 还在跑提示 | 长任务跑到一半没人知道还活着 | 自动，静默 5 分钟且有消息在等时发一次 |
| 命令前置 | 想叫停只能去面板点 | 飞书里直接发 `/停 <工单>` |
| 断点续做 | 多轮续接时上下文被压缩，前面的结论丢失 | 自动；worker 每轮结束写 checkpoint，下一轮先读它 |
| 陈单回收 | 没人管的工单一直开着，列表里分不出哪些还在做 | 自动，14 天无动静转 dropped，阈值在 `runtime.ts` 的 `STALE_MS` |
| 准入漏斗 | 有人一直 @ 但不在白名单，消息静默消失 | `./scripts/aquarium-tasks --blocked [天数]` |
| 默认只连飞书 | 不用的代码平台 Source 每次启动都加载 | 配置在 `cordis.patch.yml`，要用 GitHub 时在 profile 里打开 |
| 组队规则 | 跨文件的活没人复核 | 自动；reviewer 必须自己读 diff、自己跑检查 |

每条的原行为、改法和取舍见 [CUSTOMIZATION.md](CUSTOMIZATION.md)，完整差异在 `patches/customization.patch`。

## 接入手册

想在自己环境里跑起来，这一段是重点。踩过的坑都写在最后。

### 前置条件

| 项 | 说明 |
|---|---|
| Node | 22.19 或 24 以上，`node:sqlite` 需要 |
| DeepSeek Harness | 提供运行时和面板，`dsh` 命令来自它 |
| 飞书自建应用 | 机器人身份，需要 `im:message` 读消息、发消息权限 |
| lark-cli | 机器人凭据的 CLI 载体，`dsh` 通过它调飞书 API |
| 服务器 | 一台能常驻的内网机，能访问飞书 API |

不需要 GPU，模型走远程网关。

### 部署形态

一个 profile、一个进程、一个状态目录：

```
~/.dsh/profiles/<profile>/      # 插件 id、stateDir、模型网关
~/.dsh/state/<state>/           # 工单、会话、触发、outbox（唯一有状态的地方）
<repo>/                         # 代码，可随时替换，不含状态
```

状态和代码分离，所以换版本、换包名都不动数据。进程用 tmux 或 systemd 常驻即可。

### 装起来

步骤较多，交给编码智能体一起做更省事。对它说：

> 读这个仓库里的 SETUP.md，陪我一起把 aquarium 装起来。

它会一次问一个简短的问题，先给出完整计划，再逐步安装配置。运行时配置的对应关系（插件 id、依赖键名、环境变量前缀）见 [CUSTOMIZATION.md](CUSTOMIZATION.md) 的「运行时配置」。

装完用这条确认状态库读得出来：

```bash
./scripts/aquarium-tasks
```

### 上线后必查：轮询游标

**这是唯一可靠的判据**。进程活着、端口开着、面板能打开，都不代表它在收消息。

```bash
sqlite3 "$STATE_DIR/orchestrator.sqlite" \
  "select key, value from kv where key like 'feishu-history:%'"
```

- 启动后游标应该跳到当前时间
- 之后有新消息才推进；停在很久以前就是没在轮询

然后在飞书里发一句话，看它回不回。这一条能同时验证凭据、轮询、准入、调度四层。

### 踩过的坑

| 现象 | 原因 | 处理 |
|---|---|---|
| 一切正常但不收消息 | 换包名后 `worker-bin/*`、`worker-gitconfig` 的文件头还带旧包名，setup 当外来文件拒绝启动 | 删掉这些生成物重启，会自动重建 |
| 同上，日志里有 `Unknown agent preset` | Session 记着创建时的 preset id，改名后对不上，orchestrator 起不来 | 改 `session_projcache/sessions/*.json` 里的 `"val"` 字段 |
| 面板显示 Source `pending` | 不是加载顺序问题，多半是 orchestrator 初始化失败 | 往上翻启动日志找第一个 RemoteError |
| 机器人对某些人完全无反应 | 发送者不在白名单，消息被静默丢弃 | `aquarium-tasks --blocked 30` 看是谁 |

前两条的完整步骤在 [CUSTOMIZATION.md](CUSTOMIZATION.md) 的「升级到新的包名」。它们的共同点是**外表正常、只有消息静默丢失**，所以别用"服务看起来好不好"判断，用游标。

## 运维命令

```bash
./scripts/aquarium-tasks              # 正在跑的和最近完成的
./scripts/aquarium-tasks --all        # 全部工单
./scripts/aquarium-tasks --blocked    # 近 7 天准入漏斗：丢弃原因、被挡的人
./scripts/aquarium-tasks --blocked 30 # 同上，看 30 天
```

都是只读直连状态库，不影响运行中的服务。

## 文档

按编号顺序读，每篇只依赖前面几篇。正文为英文。

- [000 设计原则](docs/000-philosophy.md)
- [001 领域模型](docs/001-domain.md)
- [002 授权](docs/002-authorization.md)
- [003 执行](docs/003-execution.md)
- [004 提示词](docs/004-prompts.md)
- [005 面板](docs/005-panel.md)
- [006 部署](docs/006-deployment.md)：手工安装、配置、升级与排查
- [007 架构](docs/007-architecture.md)
- [008 扩展](docs/008-cookbook.md)：新增一个 Source

## 开发

```bash
pnpm install
pnpm check   # 类型检查 + 测试 + 构建
```

## 许可

[MIT](LICENSE)
