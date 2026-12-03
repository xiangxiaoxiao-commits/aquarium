# rice-fish

简体中文 | [English](README.md)

> **本仓库是改造版。** 相对上游的改动见 [CUSTOMIZATION.md](CUSTOMIZATION.md)，完整差异在 `patches/customization.patch`。上游代码由 DeepSeek Harness 团队开发，MIT 许可。

> **研究原型，仅供参考，不是 DeepSeek 官方产品。** 这份代码来自团队的日常开发实践，相当一部分工程由编码智能体完成。请按研究代码对待，不要当作可直接上生产的产品。它可能仍有缺陷，编码风格和工程实践也不一定统一，放到自己的环境之前请先审查和调整。
>
> 代码经过公开化处理，与内部版本、以及《Exploring Super-agent Design: Towards a More Autonomous Agent System》一文描述的实现在细节上并不一致。文中讨论的部分设计属于后续发展方向，这个原型尚未实现。

rice-fish 是面向单个代码仓库的主动式编码智能体，以 bundle 形式运行在 [DeepSeek Harness](https://www.deepseek.com/en/harness/) 上。它监听代码平台，可选接入飞书。白名单内的人交来任务时，它开一张工单，在自己的会话和目录里处理，然后回到原会话回复，例如提交一个合并请求。Web 面板显示哪些事需要人处理。

它同时是一种与智能体协作的方式：**尽量少占人的注意力，尽量多产出价值。** 一个能替整个团队动手的智能体，也能浪费整个团队的注意力。所以它只在被要求、或团队写下的规则允许时才行动，只在有人必须介入、或结果已经可用时才开口。设计原则和对运维者的要求见 [docs/000-philosophy.md](docs/000-philosophy.md)。

上游默认对接 GitHub。本仓库的部署改成了内网 GitLab 加飞书入口，做法和迁移步骤见 [CUSTOMIZATION.md](CUSTOMIZATION.md)。

## 安装

步骤较多，建议交给编码智能体一起完成。对它说：

> 读这个仓库里的 SETUP.md，陪我一起把 rice-fish 装起来。

它会一次问一个简短的问题，先给出完整计划，再逐步安装配置。它遵循的是 [SETUP.md](SETUP.md)。

## 文档

按编号顺序读，每篇只依赖前面几篇。

- [000 设计原则](docs/000-philosophy.md)
- [001 领域模型](docs/001-domain.md)
- [002 授权](docs/002-authorization.md)
- [003 执行](docs/003-execution.md)
- [004 提示词](docs/004-prompts.md)
- [005 面板](docs/005-panel.md)
- [006 部署](docs/006-deployment.md)：手工安装、配置、升级与排查
- [007 架构](docs/007-architecture.md)
- [008 扩展](docs/008-cookbook.md)：新增一个 Source

文档正文为英文。

## 开发

`pnpm check` 依次执行类型检查、测试和构建。

## 许可

[MIT](LICENSE)
