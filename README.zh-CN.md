<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.png">
    <img src="assets/logo.png" width="176" alt="Pit-stop">
  </picture>
</p>

# Pit-stop 1.0

[English](README.md) · 简体中文 · [安装指南](docs/INSTALL.zh-CN.md) · [安全说明](docs/SECURITY.zh-CN.md)

告诉编码助手你想体检还是改进项目。Pit-stop 会区分**已经写回工作区的修复**和**留待处理的候选补丁**。暂存内容保留在索引里，默认不提交、不推送、不发布。

> 用 pit-stop 修复这个项目里可以复现的问题，别动 billing 目录。

如果只想了解现状，可以说「用 pit-stop 体检这个项目」。直接调用 pit-stop 或明确要求改进、修复、重构时进入修复模式。用户明确只读时，优先遵守只读限制。宿主负责理解代码、判断问题和生成修改。本地引擎按需启动，无需另开模型账号或常驻服务。

## 开始使用

准备好 Node.js 22 以上版本和 Git。在可信的发行包或源码目录运行一条命令。

```sh
node bin/pit-stop.mjs install
```

引擎安装到 `~/.pit-stop/engine`，Skill 安装到 `~/.agents/skills/pit-stop`。安装器会保护已有的非托管副本。刷新宿主的技能列表或重启宿主后即可使用。其他目录与各宿主实测情况见[安装和兼容性矩阵](docs/INSTALL.zh-CN.md)。

在 [v1.0.0 下载页](https://github.com/Finn763/pit-stop/releases/tag/v1.0.0) 可获取独立 Skill、增强版离线安装包、源码和 SHA-256 校验值。

**基础模式**只需将 [skills/pit-stop](skills/pit-stop/) 复制到宿主的技能目录。没有引擎也可以诊断项目、整理问题优先级、设计修复方案并提供独立的统一差异补丁。项目文件保持不变。

Git 项目请从仓库根目录启动，告诉助手哪些路径可以改。项目和主目录不在同一磁盘卷时，先在项目所在卷选择一个位于项目以外的私有目录，整个任务都用 `--data-home` 指定它。

**增强模式**先核对引擎完整性和协议版本，再创建私有快照，逐组验收，高风险修改还要经过独立复审。最终组合复验通过后才集中写回。授权、保护条件、复审或证据不足时保留候选。恢复任务时可以追加禁区。

| 在可信的发行目录中运行 | 作用 |
| --- | --- |
| `node bin/pit-stop.mjs doctor` | 查看本机执行和受限工具能力 |
| `node bin/pit-stop.mjs update` | 从当前发行目录更新托管安装 |
| `node bin/pit-stop.mjs uninstall` | 卸载托管代码，保留运行数据 |
| `npm run smoke:package` | 在源码仓库中打包、离线安装、修复临时项目并验证清理 |

命令行提供宿主调用协议。单独运行 `start` 会盘点项目，后续由宿主提出修改。可以查看[操作示例](examples/before-after.md)与[完整协议](skills/pit-stop/references/engine.md)。

## 如何保护我已有的代码

![宿主、本地执行引擎、验收交付和候选补丁](docs/architecture.zh-CN.svg)

[打开交互图](docs/architecture.zh-CN.html) · [技术规格](docs/SPEC.zh-CN.md)

- 基线记录符合条件的实际工作文件内容、已跟踪和未跟踪输入、索引指纹。已有删除也会受到保护。
- 在独立草稿里修改，或提交精确文本替换。每次检查使用一次性副本。同一文件的独立改动可以合并，冲突则保留候选。
- 验收记录包含实际退出码、检查范围、可获取的断言或测试数量、耗时和输出摘要指纹。局部通过只说明相应范围通过。
- 写回前按当前工作区复验最终组合。组合失败时按优先级和依赖关系尝试较小组合。之后应用单个候选还要复查先前已经交付的修改。
- 写回日志支持进程中断后的恢复。旧编辑器通过已有句柄继续写入时，归档原件可保留这些内容。归属不明时需要人工核对。

**复制目录本身无法限制宿主直接修改项目，也无法约束任意代码。** 源码写入、执行、安装、构建和联网能力分别授权。陌生项目必须具备真正的受限执行条件。内置受限后端面向可运行无特权 runc 的 Linux 环境。其他环境执行可信本地测试时，需要明确权限并依靠宿主提供保护。具体边界见[安全说明](docs/SECURITY.zh-CN.md)。

## 查看和续跑

从可信目录执行，把 `PROJECT`、`RUN` 和 `GROUP` 换成项目路径、运行编号和修改组编号。使用与启动时相同的数据目录。也可以让宿主代为执行。

```sh
node bin/pit-stop.mjs list --project PROJECT
node bin/pit-stop.mjs resume RUN --project PROJECT
node bin/pit-stop.mjs report RUN --project PROJECT --summary
node bin/pit-stop.mjs report RUN --project PROJECT --markdown
node bin/pit-stop.mjs show RUN GROUP --project PROJECT
node bin/pit-stop.mjs patch RUN GROUP --project PROJECT
```

可以让助手单独复验、应用或放弃某个候选。应用时重新验收。历史报告无法授予执行或写入权限。会话切换后凭运行编号继续。宿主能力发生变化时，用 `resume RUN --agents N` 指定当前可用的独立上下文数量。写回中断时按[恢复说明](docs/SECURITY.zh-CN.md#写回与恢复)处理。

## 验证与开发

- [测试场景和发布检查](docs/VERIFICATION.zh-CN.md)
- [三组对照评测方法](benchmark/README.zh-CN.md)与[受控结果](benchmark/results/README.zh-CN.md)
- [变更记录](CHANGELOG.md) · [贡献规则](AGENTS.md) · [MIT 许可证](LICENSE)

仓库开发检查需要 Node.js 22 以上版本、Git 和 Python 3.11 以上版本。运行包无需第三方 npm 依赖。

```sh
npm run check
npm test
npm run smoke:package
npm run build
```

### 简单来说

想了解问题就说「体检」，允许修改就说「修复」。增强版只交付验收通过的组合，剩下的修改保留成可以单独处理的候选。
