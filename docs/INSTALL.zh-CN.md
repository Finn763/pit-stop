# 安装、升级与卸载

[English](INSTALL.md) · [引擎协议](../skills/pit-stop/references/engine.md) · [安全边界](SECURITY.zh-CN.md)

使用来源可信的发行目录，把引擎、Skill 和运行数据放在目标项目外。插件加载、Skill 发现、受限测试和通过验收写回分别验证。

## 增强模式

需要 Node.js 22 以上版本和可信搜索路径中的 Git。无需先安装目标项目的依赖。在可信源码目录运行一条命令。

```sh
node bin/pit-stop.mjs install
```

已有本地 npm 压缩包时，也可以在压缩包所在目录执行离线安装。

```sh
npm exec --offline --yes --ignore-scripts --package="$PWD/finn763-pit-stop-1.0.0.tgz" -- pit-stop install
```

请在可信目录中使用 Bash 或 PowerShell。命令通过 `$PWD` 指定绝对路径，避免 npm 到上级项目目录中查找压缩包。

安装器写入引擎、可选护栏和托管 Skill，返回绝对位置及可选的 Claude Hook 配置。不会改动终端配置、宿主设置或目标项目。

| 默认位置 | 内容 |
| --- | --- |
| `~/.agents/skills/pit-stop/` | Skill、参考文档、模板和定位器 |
| `~/.pit-stop/engine/` | 引擎、护栏和命令行入口 |
| `~/.pit-stop/install.json` | 版本、路径及完整性清单 |
| `~/.pit-stop/state/` | 独立于安装的本地运行数据 |

可用 `--skills-dir 绝对目录` 指定 Skill 的父目录，更新和卸载时保持一致。每份托管安装对应一个 Skill 位置。其他可信的独立副本和插件也能共用引擎。已有旧版或手工副本时请选择空闲目录，避免宿主重复加载。

刷新宿主后可从可信目录检查默认安装。以下命令适用于 Bash 和 PowerShell。

```sh
node "$HOME/.pit-stop/engine/bin/pit-stop.mjs" doctor
node "$HOME/.agents/skills/pit-stop/scripts/locate.mjs" PROJECT
```

定位器会核对引擎和协议，托管副本还会检查 Skill 清单。启动时再检查实际项目。引擎缺失、损坏或不兼容时可以使用基础模式。缺少授权或验收条件时，相关修改停留在候选状态。禁止使用目标仓库中的同名程序代替可信引擎。

## 基础模式

把 [完整 Skill 目录](../skills/pit-stop/) 复制到可信的用户级技能目录下，保留目录名 `pit-stop`、参考文档、模板和脚本。刷新宿主后即可诊断并提供候选补丁，基础流程无需 Node 或 Git。

`npx skills add Finn763/pit-stop` 会从远程仓库安装。如果需要固定使用 v1.0.0，请下载[独立技能包](https://github.com/Finn763/pit-stop/releases/download/v1.0.0/pit-stop-1.0.0-skill.zip)。通过技能管理器安装的副本可用原管理器更新。手动替换前请先保存本地改动。

## 入口和实测范围

表内的安装和发现结果只代表实际测试到的环节。模型改仓实测单独注明。未验证的组合不承诺增强能力。

| 宿主 | 入口 | Windows | WSL2 Ubuntu | macOS |
| --- | --- | --- | --- | --- |
| Claude Code | `claude plugin marketplace add PATH` 后运行 `claude plugin install pit-stop@pit-stop` | 2.1.358 校验、安装、启用、发现技能 | 未验证 | 未验证 |
| Codex | `codex plugin marketplace add PATH` 后运行 `codex plugin add pit-stop@pit-stop`，或直接复制 Skill | CLI 0.180.0 本地安装启用，桌面端显式加载后完成模型改仓 | Windows 桌面端通过本地命令行驱动 WSL 项目，显式加载 Skill 并用无特权 runc 执行。Linux 原生 CLI 未验证 | 未验证 |
| Cursor | [.cursor-plugin](../.cursor-plugin/plugin.json) 或[规则](../.cursor/rules/pit-stop.mdc)配合 Skill | 仅结构检查 | 未验证 | 未验证 |
| Gemini CLI | `gemini extensions install PATH`，包含[清单](../gemini-extension.json)和[命令](../commands/pit-stop.toml) | 未验证 | 0.74.1 安装、启用、发现技能 | 未验证 |
| Pi | 本地 Pi 包中的[扩展](../.pi/extensions/pit-stop.ts)和技能 | 1.12.0 经 RPC 发现扩展和技能 | 未验证 | 未验证 |
| OpenCode | 将[命令](../.opencode/command/pit-stop.md)和完整 Skill 放入可信配置 | 2.6.7 经 ACP 发现命令 | 未验证 | 未验证 |
| Hermes | [plugin.yaml](../.hermes-plugin/plugin.yaml)、[注册模块](../.hermes-plugin/__init__.py)和 `skills/` 放入同一插件目录 | 已安装的 Python 运行时通过 Plugin Doctor 注册检查 | 未验证 | 未验证 |
| Devin | [清单](../.devin-plugin/plugin.json)及 `devin plugins install --local PATH` | 未验证 | 3000.18.13 安装前需要登录 | 未验证 |
| Kimi | [.kimi-plugin](../.kimi-plugin/plugin.json) 或复制 Skill，可用 `--skills-dir PATH` 选择目录 | 未验证 | 2.11.0 ACP 初始化成功，创建会话需认证 | 未验证 |
| Windsurf | [规则](../.windsurf/rules/pit-stop.md)配合完整 Skill | 仅结构检查 | 未验证 | 未验证 |
| 通用 Skill 与 CLI | 复制 Skill 或从本地包安装 | 已测安装、发现、交付和恢复 | 已测安装、发现、本地及受限交付和恢复 | 已配置 CI，未验证 |

Git 项目从仓库根目录启动，子目录用 `--scope` 限定。安装 Git 后也可处理仓库外的独立文件夹。本机切换上下文时保留运行编号和原数据目录。

宿主能否自动选中正确的 Skill、派发独立复审或提供受限运行环境，仍取决于实际能力与权限。

## 平台要求

- 写回需要支持硬链接的本地文件系统。替换已有文件时在同一卷保留原件。项目和主目录分属不同盘符时，定位器会报告 `dataHomeRequired`。从首次启动修复开始，每个项目命令都加 `--data-home 绝对目录`，选择与项目同卷、位于项目外且已存在的私有目录。状态位于该目录下的 `.pit-stop/state`。
- Windows 替换已有文件需要系统 Windows PowerShell 能检查元数据。存在额外受保护的元数据或无法保留原件时只提供候选。
- Linux 元数据检查使用系统 Python 3 标准库。WSL 下请选择原生 Linux 文件系统，Windows 的 9P 挂载无法提供同等保证。
- macOS 配有 BSD 元数据检查路径，需要本机实测后才能声明增强支持。
- 陌生代码以及获准的构建和安装需要 Linux 受限后端。用 `doctor` 查看实际可用工具。可信本地测试的额外授权见[安全说明](SECURITY.zh-CN.md)。

## 可选 Claude 护栏

宿主支持参数数组和启动失败拦截时，先检查安装或更新返回的 `claudeHook`，再把它作为一项加入可信用户配置的 `hooks.PreToolUse` 数组。保留其他条目。此配置使用 Node 和已安装护栏的绝对路径。路径变化时重新注册，卸载前移除对应条目。

仓库内的 [.claude/settings.json](../.claude/settings.json) 只适用于这份可信源码和 Bash 或 Git Bash。不要把项目相对路径的 Hook 复制进全局设置。旧启动入口继续保留。护栏需要 Node.js 22 以上版本。独立命令测试通过只能验证程序本身。

## 更新与卸载

在希望使用的可信发行目录运行对应命令。

```sh
node bin/pit-stop.mjs update
node bin/pit-stop.mjs uninstall
```

也可以从已安装的引擎执行卸载。单独安装的插件由各宿主管理。已有本地改动或额外文件会阻止替换。若安装中断，可能留下锁和交换目录。先确认安装进程已停止并保留各版本，再核对后重装。不要删除运行记录来解决安装问题。

### 简单来说

只需诊断就复制完整 Skill。需要自动验收和安全写回，在可信发行目录执行一次安装命令，再检查目标环境的权限和运行条件。
