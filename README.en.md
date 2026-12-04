# aquarium

[简体中文](README.md) | English

> **This is a customized fork.** On top of upstream it adds receipts for messages that end without work, a still-running notice for long turns, Feishu commands handled at the source, a checkpoint a worker leaves for the next assignment, and rules for spawning reviewers. Each is documented in [CUSTOMIZATION.md](CUSTOMIZATION.md); the full diff is in `patches/customization.patch`. Upstream code is by the DeepSeek Harness team, MIT licensed.

> **Research prototype for reference only, not an official DeepSeek product.** This code grew out of our team's day-to-day development work, with much of the engineering done by coding agents. Treat it as research code, not production-ready software. It may still contain bugs, and its coding style and engineering practices may be inconsistent. Review and adapt it before using it in your own environment.
>
> We have adapted it for publication, so it is not identical to our internal version or the implementation described in *Exploring Super-agent Design: Towards a More Autonomous Agent System*. Some designs discussed in the article are directions for future development and are not implemented in this prototype.

aquarium is a proactive coding agent for one GitHub repository, packaged as a bundle for [DeepSeek Harness](https://www.deepseek.com/en/harness/). It listens to GitHub and, optionally, Feishu. When someone allowed asks the agent for work, it opens a work item, works on it in its own agent session and directory, and answers in the original conversation, for example with a pull request. A web panel shows what needs a person.

It is also a way of working with an agent: **take as little human attention as possible, and give as much value as possible.** An agent that can act for a whole team can also waste a whole team's attention, so it acts only when asked or when a rule the team wrote allows it, and speaks only when someone must act or can use a result. [docs/000-philosophy.md](docs/000-philosophy.md) explains the principle and what it asks of the operator.

Upstream targets GitHub. This fork's deployment runs against an internal GitLab with Feishu as the entry point; see [CUSTOMIZATION.md](CUSTOMIZATION.md) for the adapter and the migration steps.

## What this fork adds

Upstream speaks only when there is a result or a decision. A month of running it surfaced three blind spots, and two problems that only show up over time.

| Change | Problem it solves | How to use it |
|---|---|---|
| Silent receipts | A message that ends without work looks the same as one nobody saw | Automatic; `AQUARIUM_SILENT_RECEIPTS=off` restores upstream |
| Still-running notice | A long turn is indistinguishable from a dead one | Automatic, after five quiet minutes while someone waits |
| Commands at the source | Stopping a ticket meant finding the panel | `/停 <ticket>` in Feishu |
| Checkpoint | Resumed turns rebuilt state from a compacted history | Automatic; the worker writes one per turn and the next reads it |
| Stale ticket sweep | The open list mixed live work with tickets nobody wanted | Automatic, 14 days of silence ends in `dropped`; `STALE_MS` in `runtime.ts` |
| Admission funnel | People address the bot and never learn the allow-list refused them | `./scripts/aquarium-tasks --blocked [days]` |
| Feishu only by default | A Source nobody used loaded and logged `pending` on every start | Set in `cordis.patch.yml`; turn GitHub on in the profile if you need it |
| Reviewer rules | Nothing checked work that spanned files | Automatic; the reviewer reads the diff and runs the checks itself |

## Getting it running

### Before you start

| Requirement | Notes |
|---|---|
| Node | 22.19 or 24+; `node:sqlite` is required |
| DeepSeek Harness | Provides the runtime and the panel; the `dsh` command comes from it |
| Feishu app | Bot identity with message read and send scopes |
| lark-cli | How the bot's credentials reach the Feishu API |
| A host | One always-on machine inside your network with access to Feishu |

No GPU: models run behind a remote gateway.

### Deployment shape

One profile, one process, one state directory:

```
~/.dsh/profiles/<profile>/      # plugin ids, stateDir, model gateway
~/.dsh/state/<state>/           # tickets, sessions, triggers, outbox — the only state
<repo>/                         # code, replaceable, holds no state
```

Keeping state out of the checkout is what makes upgrading and renaming safe. Run it under tmux or systemd.

### Setup

Setup has many steps, so an agent does it with you. Ask your coding agent:

> Read SETUP.md in this repository and set up aquarium with me.

It asks one short question at a time, shows the full plan once, and then installs and configures everything. [SETUP.md](SETUP.md) is what it follows. Runtime configuration — plugin ids, dependency keys, environment-variable prefix — is in the "运行时配置" section of [CUSTOMIZATION.md](CUSTOMIZATION.md).

Confirm the store reads:

```bash
./scripts/aquarium-tasks
```

### After it starts: check the poll cursor

**This is the only reliable signal.** A live process, a listening port and a working panel do not mean the Source is reading messages.

```bash
sqlite3 "$STATE_DIR/orchestrator.sqlite" \
  "select key, value from kv where key like 'feishu-history:%'"
```

The cursor should jump to the current time on start, and advance as messages arrive. Stuck in the past means no polling. Then send the bot a message in Feishu: that one step exercises credentials, polling, admission and dispatch together.

### Traps we hit

| Symptom | Cause | Fix |
|---|---|---|
| Everything looks fine, no message arrives | After a rename, `worker-bin/*` and `worker-gitconfig` still carry the old package name in their header, so setup refuses them as foreign | Delete those generated files and restart; they are rewritten |
| Same, with `Unknown agent preset` in the log | Sessions remember the preset id they were created with, which carries the package name; the orchestrator never resumes | Rewrite the `"val"` fields in `session_projcache/sessions/*.json` |
| A Source shows `pending` | Usually not a mount-order problem but an orchestrator that failed to initialize | Scroll up to the first RemoteError in the start log |
| The bot ignores certain people | They are not on the allow-list and their messages are dropped silently | `aquarium-tasks --blocked 30` shows who |

The first two share a bad property: **the outside looks healthy and only messages are lost**. That is why the cursor, not the process, is the thing to check. Full steps are in the "升级到新的包名" section of [CUSTOMIZATION.md](CUSTOMIZATION.md).

## Operations

```bash
./scripts/aquarium-tasks              # running, then recently finished
./scripts/aquarium-tasks --all        # every ticket
./scripts/aquarium-tasks --blocked    # last 7 days: drop reasons, refused senders
./scripts/aquarium-tasks --blocked 30 # same, over 30 days
```

All read the store directly, read-only, and never disturb the running service.

## Documentation

Read the numbered documents in order; each builds only on the ones before it.

- [000 Philosophy](docs/000-philosophy.md)
- [001 Domain model](docs/001-domain.md)
- [002 Authorization](docs/002-authorization.md)
- [003 Execution](docs/003-execution.md)
- [004 Prompts](docs/004-prompts.md)
- [005 Panel](docs/005-panel.md)
- [006 Deployment](docs/006-deployment.md): manual setup, configuration, upgrades and troubleshooting
- [007 Architecture](docs/007-architecture.md)
- [008 Cookbook](docs/008-cookbook.md): adding a Source

## Development

`pnpm check` runs the typecheck, the tests and the build.

## License

[MIT](LICENSE)
