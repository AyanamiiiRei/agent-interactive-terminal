<h1 align="center">🖥️ Agent Interactive Terminal</h1>

<p align="center">有状态、跑在真实 PTY 上的终端会话，让智能体和人在同一块屏幕前协作。</p>

<p align="center">
  🌐 <a href="README.md">English</a> · <b>简体中文</b>
</p>

<p align="center">
  <a href="https://github.com/AyanamiiiRei/agent-interactive-terminal/actions/workflows/ci.yml"><img src="https://github.com/AyanamiiiRei/agent-interactive-terminal/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-yellow.svg" alt="License: MIT"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/node-%3E%3D20-brightgreen" alt="Node"></a>
  <a href="https://github.com/AyanamiiiRei/agent-interactive-terminal/stargazers"><img src="https://img.shields.io/github/stars/AyanamiiiRei/agent-interactive-terminal?style=social" alt="Stars"></a>
</p>

[**▶ 在线演示**](https://ayanamiiirei.github.io/agent-interactive-terminal/) —— 共享面板的录制回放，密码交接和只读/封禁都可以自己点一遍。

> DeepSeek Harness bundle：八个 `terminal_*` 工具、一块实时共享的 xterm 面板，以及不经过模型上下文的密码交接。测试状态以 CI 为准，CI 在 Linux 的 Node 20/22 上运行；完整设计见 [docs/design.zh.md](docs/design.zh.md)。

## 为什么

模型常用的 `exec` 没有 TTY：程序不进入交互模式，长任务看不到过程，密码会被卷进对话，人也无法和模型共用同一个 shell。

这个项目把终端做成有身份、有屏幕、有相位、有租约的资源。模型读取离散的屏幕快照，而不是一条字节流；人可以随时接管、只读或彻底断开连接。

## 安装

需要 Node.js 20+ 和用于编译 `node-pty` 的 C++ 工具链。在 DSH 的 Plugins → Discover 里添加市场索引：

```text
https://raw.githubusercontent.com/AyanamiiiRei/agent-interactive-terminal/main/plugin-market.json
```

搜索 `agent-interactive-terminal` 安装，或在 Add plugin 里直接填 Git 规格。首次安装要批准 `node-pty` 的构建脚本；升级到新版本后重启一次 DSH。

```bash
git clone https://github.com/AyanamiiiRei/agent-interactive-terminal.git
cd agent-interactive-terminal
npm install
npm run build
```

### 平台

优先使用 Unix shell（zsh/bash）：Linux 和 macOS 直接使用本机 zsh/bash；macOS 未设置 `$SHELL` 时默认 `/bin/zsh`。Windows 自动寻找 `wsl.exe`：可用时在 WSL 里启动 zsh（没装 zsh 就用 bash），并把生成的 rc 翻译成 WSL 路径；找不到 WSL 时退回 PowerShell 7、Windows PowerShell 或 `cmd.exe`。手动选 zsh/bash 但没有 WSL 会明确报错。原生 PowerShell/cmd 没有提示符标记，等待会退回屏幕内容和输出静默判断，精度不如 WSL。

## 快速开始

```bash
npm run demo -- "git status"   # 一条命令，看模型拿到的屏幕和状态行
npm run demo                   # 交互循环：/snap、/wait、/key、/resize、/quit
npm run attach                 # 浏览器 attach 示例，打开终端里打印的地址
```

## 在 DSH 里

终端图标在会话标题栏。点开后右侧是 xterm 面板，会话标签按当前顺序编号，中键关闭；agent 活跃时，上边栏和终端下方会环绕 RGB 流光。当前标签的租约、只读、断开和密码等待都显示在状态胶囊里。

- **面板提醒**：新终端出现时展开右侧的终端页并聚焦；密码提示无论之后才出现，还是首轮轮询时就已经在等待，都会展开并聚焦面板、选中对应的终端。agent 的普通写入只展开收起的列，不会把侧边栏从你正在看的页签抢过去，并且每个终端最多每 60 秒提醒一次。刷新后的首轮轮询不会为已经存在的终端弹出面板。
- **键盘归属**：人敲键即接管，停手几秒自动交回；agent 的写入会在这段时间排队，上边栏显示排队命令和取消按钮，交还后按顺序执行。
- **访问级别**：`collaborate`（协作）、`observe`（只读）、`sealed`（读写都断开，列表里只剩脱敏记录）。只读和断开都会拒绝排队，并返回不同的错误。
- **工具策略**：默认交互式优先，也可切换为一次性命令优先或强制交互式；后者会隐藏 agent 的 bash。另有“主动使用交互式终端”开关，让 REPL 任务先进入 python 等交互环境。
- **设置**：主题、字体、光标、快捷键、回滚、响铃、复制粘贴、租约超时都在终端设置里；主题默认跟随 DSH，也可固定成某一套调色板。

## 在 Codex 里

同一个终端内核也提供 MCP stdio server 和一份 Codex 插件。构建之后把仓库加进 Codex 的插件市场：

```bash
npm install && npm run build
codex plugin marketplace add /path/to/agent-interactive-terminal
codex plugin add agent-interactive-terminal@agent-interactive-terminal
```

启动 `codex` 后让模型打开终端，`terminal_open` 的结果会带一个本地面板地址；在浏览器里打开就能和模型共用同一个 shell，接管、只读、断开和密码输入都在面板里完成。完整说明见 [docs/codex.zh.md](docs/codex.zh.md)。

同一个终端也可以出现在 ChatGPT 桌面版的对话侧边栏里。这个桌面版内部就是 Codex；`interactive_terminal` 通过 MCP Extensions 声明了一个 `thread` 入口。重启桌面版并新建 Codex 会话后，在侧边栏里选择 **Interactive Terminal** 即可。这个窗口复用 DSH 适配器里的同一套 React 面板，只是把 WebSocket 传输换成了 MCP stdio 适配层。它和 Codex 自带的 **终端** 是两套东西：自带终端是 Codex 自己的 PTY，而 Interactive Terminal 驱动本项目的 `terminal_*` 会话，有屏幕快照、等待、租约和只读/断开。

不用插件市场时也可以直接注册 MCP server：

```bash
codex mcp add ait -- node /path/to/agent-interactive-terminal/plugins/codex/bin/ait-mcp.mjs
```

MCP server 也可以独立运行，供其他支持 MCP 的客户端使用：

```bash
npm run mcp          # 或者构建后执行 node dist/mcp/cli.js
npm run panel        # 单独起一个面板，手动打开 shell
```

## 在代码里

不依赖任何智能体框架，可以直接使用 `TerminalRegistry`：

```ts
import { TerminalRegistry } from 'agent-interactive-terminal'

const sessions = new TerminalRegistry({ maxSessions: 2 })
const session = await sessions.open({ name: 'build', cols: 100, rows: 30 })

await session.write('npm run dev')
const result = await session.wait({ match: ['ready in'], timeoutMs: 60_000 })
console.log(result.outcome, result.view.text)

session.takeOver()
await session.write('y', { origin: 'human' })
session.handBack()
await session.close()
```

也可以把 `createTerminalTools(registry)` 交给自己的模型运行时。密码提示会让 `wait` 返回 `human_required` 并挂起 agent；用 `session.write(secret, { origin: 'human' })` 回答，密码不会经过模型。`npm run attach` 的浏览器示例只绑定 `127.0.0.1`，没有鉴权，仅供本地演示。

## 工具

| 工具 | 作用 |
| --- | --- |
| `terminal_open` | 打开会话，返回 id、状态行和初始屏幕 |
| `terminal_send` | 写入文本（默认回车提交），并等待结算：提示符、输入等待、匹配、800 毫秒静默或超时；结算时带上 shell 报告的退出码 |
| `terminal_wait` | 只等待，不写入；不带 `match`/`quietMs` 时，前台程序静默 800 毫秒后返回 `quiet` |
| `terminal_snapshot` | 读取屏幕或输出尾部，可按版本号取增量 |
| `terminal_key` | 按下具名按键（如 `ctrl-c`、`enter`、`page-down`），或输入单个可打印字符（如 `q`） |
| `terminal_resize` | 调整终端尺寸 |
| `terminal_close` | 关闭会话并清理进程树 |
| `terminal_list` | 列出会话、相位、尺寸、目录、alt 状态和名字 |

## 仓库结构

一个仓库，一个 `main` 分支。会话内核、工具和协议共享；宿主差异留在适配层，不用长期分支维护 Codex 移植。

```
src/screen/        headless xterm 屏幕模型
src/pty/           node-pty 与前台进程观测
src/session/       会话、注册表、shell 启动
src/tools/         八个工具
src/mcp/           MCP stdio server
src/panel/         独立面板与 Codex MCP App 适配层
client/            DSH 浏览器半边与 xterm 面板
plugins/codex/     Codex 插件清单与 stdio 启动器
test/              核心、MCP 与面板测试
```

Codex 适配器直接复用 DSH 的 `TerminalPanel` / `TerminalView` React 组件，只把 WebSocket 换成 MCP 传输。GitHub 仓库同时维护两个宿主；分支只用于短期实验，不用于长期维护 Codex 版本。

## 设计

屏幕只有一份，两种投影：给模型的是文本，给浏览器的是序列化 ANSI。写入是动作，等待是查询，状态是事实，三者分开。授权在会话创建时给定，由服务端执行，不是前端丢按键。

## 状态

已实现屏幕快照、等待、租约、密码交接、密钥注入、审计、zsh/bash 集成、共享面板、macOS 和 Windows WSL 启动。尚未实现：审计之外的打码区间、空闲会话回收、fish 集成；细节和明确的非目标见 [ROADMAP.md](ROADMAP.md)。

## 许可证

MIT，见 [LICENSE](LICENSE)。

<p align="center">如果这个项目帮你省了点事，点个 ⭐ 就是最好的支持。</p>

<p align="center">🌐 <a href="README.md">Read this in English</a></p>
