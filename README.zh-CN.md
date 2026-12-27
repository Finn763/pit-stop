<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.png">
    <img src="assets/logo.png" width="176" alt="Pit-stop">
  </picture>
</p>

<h1 align="center">pit-stop</h1>

<p align="center"><a href="README.md">English</a> · <strong>简体中文</strong></p>

Pit-stop 是一款编程助手技能。它能检查项目、给出问题的复现步骤，并提出修复方案。安装本地引擎后，助手还可以在隔离副本中测试补丁，把通过检查的改动写回项目，同时保留你已暂存的内容。

[![pit-stop 如何完成只读体检、验证修复和保留待处理补丁](docs/architecture.zh-CN.svg)](https://finn763.github.io/pit-stop/architecture.zh-CN.html)

<p align="center"><a href="https://finn763.github.io/pit-stop/architecture.zh-CN.html">打开交互式流程图 →</a></p>

## 选择安装方式

### 基础版 · 只读体检和补丁建议

[下载独立技能包](https://github.com/Finn763/pit-stop/releases/download/v1.0.0/pit-stop-1.0.0-skill.zip)，解压后把整个 `pit-stop` 文件夹复制到编程助手的技能目录。如果已有仓库源码，也可以直接复制 [skills/pit-stop](skills/pit-stop/) 目录。

刷新技能列表后，试着这样问助手。

> 用 pit-stop 体检这个项目。列出最值得关注的三个问题，告诉我怎么复现。不要修改任何文件。

基础版无需安装 Node.js 或 Git。你可以请助手生成补丁，检查后自己决定是否应用。

### 增强版 · 验证修复并写回项目

[下载增强版离线安装包](https://github.com/Finn763/pit-stop/releases/download/v1.0.0/finn763-pit-stop-1.0.0.tgz)，其中已包含技能和本地引擎。准备好 Node.js 22 或更高版本、npm 和 Git。用 Bash 或 PowerShell 进入存放 `.tgz` 文件的可信目录，执行以下命令。

```sh
npm exec --offline --yes --ignore-scripts --package="$PWD/finn763-pit-stop-1.0.0.tgz" -- pit-stop install
```

刷新技能列表，在 Git 仓库根目录打开项目，告诉助手哪些地方可以改。

> 用 pit-stop 修复这个项目里可以复现的问题。保留我已有的修改，别动 billing 目录。

引擎按需启动，模型由编程助手提供，无需额外账号或常驻服务。

**只想检查时，请明确说「只读体检」。** 直接调用 Pit-stop 默认进入修复模式，明确的只读要求始终优先。

[安装与兼容性](docs/INSTALL.zh-CN.md) · [版本说明与校验值](docs/release-notes/v1.0.0-zh-CN.md)

<details>
<summary>从源码安装、检查环境或卸载</summary>

准备好 Node.js 22 或更高版本和 Git，在可信的源码目录中执行安装命令。

```sh
node bin/pit-stop.mjs install
```

技能默认安装在 `~/.agents/skills/pit-stop`，引擎安装在 `~/.pit-stop/engine`。安装器会保留手动安装的副本。如果默认路径已被占用，请另选空闲目录。

| 在源码目录执行的命令 | 作用 |
| --- | --- |
| `node bin/pit-stop.mjs doctor` | 检查运行环境和可用工具 |
| `node bin/pit-stop.mjs update` | 更新托管安装 |
| `node bin/pit-stop.mjs uninstall` | 卸载程序，保留任务记录 |

如果项目和用户主目录不在同一个磁盘卷，请在项目所在卷上选一个位于项目之外的私有目录。整个任务都用 `--data-home` 指定该目录。

</details>

## 已有的修改会怎样？

报告会分开列出**已写回的修复**和**待处理的补丁**。你可以让助手逐个复验、应用或放弃补丁。

1. 引擎记录当前文件和 Git 暂存区的状态，包括已暂存的删除操作和符合条件的未跟踪文件。
2. 每组修复都在临时副本中验证。报告记录检查范围、退出码，以及能获取的测试或断言数量。
3. 写回前，引擎根据项目的最新状态一起验证这些修改。如果组合检查失败，就按优先级和依赖关系拆成更小的组合重试。
4. 通过验证的改动才会写回。存在冲突或证据不足的补丁留待处理，高风险修改还要经过独立复审。

Pit-stop 不会自动提交、推送或发布代码。如果写回中断，可以根据日志[恢复任务](docs/SECURITY.zh-CN.md#写回与恢复)。

**运行项目代码前**，请先查看[安全说明](docs/SECURITY.zh-CN.md)。执行代码、修改文件、构建、安装和联网都需要分别授权。运行不可信代码需要受限环境，内置方案要求 Linux 支持 rootless runc。助手在引擎之外执行的操作由助手自身的权限设置约束。

[查看一次完整修复](examples/before-after.zh-CN.md) · [技术规格](docs/SPEC.zh-CN.md)

<details>
<summary>用命令行查看报告或继续任务</summary>

保留运行编号和原来的私有数据目录。在可信源码目录里执行以下命令，把 `PROJECT`、`RUN` 和 `GROUP` 分别换成项目路径、运行编号和修改组编号。

```sh
node bin/pit-stop.mjs list --project PROJECT
node bin/pit-stop.mjs resume RUN --project PROJECT
node bin/pit-stop.mjs report RUN --project PROJECT --summary
node bin/pit-stop.mjs report RUN --project PROJECT --markdown
node bin/pit-stop.mjs show RUN GROUP --project PROJECT
node bin/pit-stop.mjs patch RUN GROUP --project PROJECT
```

历史报告不会授予执行或写入权限。如果可用的独立助手数量发生变化，用 `resume RUN --agents N` 指定当前数量。更多命令见[引擎协议（英文）](skills/pit-stop/references/engine.md)。

</details>

## 开发与验证

仓库检查需要 Node.js 22 或更高版本、Git 和 Python 3.11 或更高版本。引擎运行时无需第三方 npm 依赖。

```sh
npm run check
npm test
npm run smoke:package
npm run build
```

[验证记录](docs/VERIFICATION.zh-CN.md) · [评测方法](benchmark/README.zh-CN.md) · [评测结果](benchmark/results/README.zh-CN.md) · [更新记录（英文）](CHANGELOG.md) · [贡献指南（英文）](AGENTS.md) · [MIT 许可证](LICENSE)
