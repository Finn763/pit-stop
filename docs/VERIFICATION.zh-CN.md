# 发布检查

[English](VERIFICATION.md) · [宿主证据矩阵](INSTALL.zh-CN.md) · [安全边界](SECURITY.zh-CN.md) · [效果评测](../benchmark/README.zh-CN.md)

在可信源码目录准备 Node.js 22 以上版本、Git 和 Python 3.11 以上版本。Go、不同文件系统特性和受限执行后端有单独的能力检查。平台跳过的项目不能作为该平台通过的依据。

```sh
npm run check
npm test
npm run smoke:package
npm run build
node benchmark/replay.mjs --inspect
node benchmark/replay.mjs --inspect --atlas
node benchmark/replay.mjs --inspect --confirmation
```

在具备无特权 runc 的 Linux 环境，可以要求真实受限执行。最后一条命令会在隔离环境中运行第一批保存的项目与候选代码。其他样本的命令见[重放说明](../benchmark/results/README.zh-CN.md#可比性和复现)。

```sh
PIT_STOP_REQUIRE_RESTRICTED=1 npm test
PIT_STOP_REQUIRE_RESTRICTED=1 npm run smoke:package
PIT_STOP_BENCH_RESTRICTED=1 node benchmark/replay.mjs --allow-exec
```

跨卷专项可将 `PIT_STOP_TEST_OTHER_TMP` 指向另一个本地卷上的可写临时目录。用例会在其中建立独立子目录。

推送和拉取请求会在 Windows、Ubuntu 和 Intel 版 macOS 上分别测试 Node.js 22、24、26。要在 Apple 芯片上运行相同的 macOS 测试，可以在手动启动 `ci` 工作流时勾选 `macos_arm64`。各编程助手的单独验证结果见[安装与兼容性](INSTALL.zh-CN.md)。

## 必测场景

表中名称对应 [test 目录](../test/) 下的测试文件。所有写入、终止进程和冲突恢复均使用临时项目。完整结果须同时看退出状态、失败数和跳过数。

| 编号 | 场景与观察结果 | 验证入口 |
| ---: | --- | --- |
| 1 | 有 HEAD 的干净副本完成体检后，工作区和索引字节不变 | cli |
| 2 | 已修改文件按实际内容建立基线，用户原有修改得到保留 | flow、workspace |
| 3 | 保留暂存内容和未跟踪文件，保护已有删除、被忽略路径和嵌套仓库 | flow、lifecycle、workspace、project-boundaries |
| 4 | 同一文件内互不重叠的修改合并后仍然存在 | patch、flow |
| 5 | 并发编辑使旧证据失效，合并后重新检查。跨数据目录写回不能留下混合快照 | lifecycle、continuity、publication-contract |
| 6 | 重叠冲突留作候选，原工作区仍是用户版本 | patch、flow |
| 7 | 可重复的无关失败如实报告，独立修复仍可通过 | acceptance、runner-evidence |
| 8 | 新失败、断言丢失和历史覆盖削弱阻止写回。降速修改被保留，独立重构仍可交付 | lifecycle、acceptance-regression、unittest-coverage、measured-performance |
| 9 | 单独通过但组合失败时隔离冲突组，并复验其余修改。之后应用候选仍需满足先前约束 | combination、lifecycle |
| 10 | 30 项已确认发现中产生 15 组修改，交付 10 组，另留 5 个独立候选 | scenarios |
| 11 | 完整套件不可用时，局部检查不能替代高风险验收。跨语言修复分别核实受影响语言的覆盖 | acceptance、combination、mixed-suite |
| 12 | 陌生项目无执行授权时拒绝运行。受限后端另有 Linux 实测 | runner、runner-evidence |
| 13 | 无法保护工作区时降级。缺少受限后端时阻止对应操作 | cli、runner |
| 14 | 无子 Agent 时不会派发调查，高风险自审不能通过。更换宿主后可用原记录补充独立复审 | map、combination、host-transfer |
| 15 | 新进程利用运行编号恢复范围、尝试、费用与候选 | cli、policy、flow |
| 16 | 检查中断后仍保留已启动次数。写回恢复期间再次终止也可查到回滚凭据 | transaction、transaction-edges、recovery-cli、check-continuity、publication-contract |
| 17 | 部分写入、日志写入失败、编辑器保存和元数据异常均验证原件或人工核对位置 | transaction、transaction-edges、metadata、receipts |
| 18 | 重复补丁遭拒，两个运行不能重复认领同一修复 | scenarios、policy、evidence |
| 19 | 复审与返工计入修复阶段，累计 20 美元后熔断，仍可保存活动草稿 | lifecycle、policy、flow |
| 20 | 未知费用限制并发。未知金额与零费用分开，Token 另列覆盖状态 | decisions、policy、check-continuity |
| 21 | 没有可修问题时正常结束，不强制产生建议 | cli、flow |
| 22 | 只读体检、隔离验证和报告不改变原项目 | flow、cli |
| 23 | 合成敏感样本、个人路径和疑似凭据不进入输出 | privacy、cli、adapters |
| 24 | 独立复制、托管更新、离线安装包修复、卸载及降级 | install、cli、scripts/smoke-package.mjs |
| 25 | 引擎缺失、清单变化、身份或协议不符时拒绝增强发现 | install |

另在 Linux 中安装 Windows 生成的压缩包，验证两个启动入口、无害输入放行与模拟推送拦截。受限修复保留了暂存索引、用户注释和未跟踪便笺。Windows 还验证了主目录和项目分盘、中文项目路径、使用同卷私有数据目录，以及先保留候选再补齐授权并应用。

## 大型工作区

可运行 `node scripts/smoke-monorepo.mjs`。脚本在磁盘创建 120 个 JavaScript 和 Python 子包，共 12,001 个合格文件，带有暂存输入、未暂存编辑和忽略内容。多个 CLI 进程依次核对扫描上限、省略模块及检查记录。独立摘要比对全部文件的字节、权限位和修改时间，包含 Git 索引。登记两条路径用于验证记账，不据此声称模型完成了语义调查。

## 独立复审实测

Windows 临时安装的示例要求同时匹配租户和所有者。原行为未通过检查，修改后 4 个针对性用例、5 个完整发现用例全部通过。独立模型上下文根据需求、相关代码、差异和证据复审，批准并组合复验后才交付。另一个被拒绝的方案保留为候选。

Ubuntu WSL2 用离线安装包和无特权 runc 验证了公开接口的数量门槛。缺少复核者时只保留候选。随后在原运行中由独立上下文复审，修复后 6 个针对性用例、8 个完整发现用例通过。组合复验后交付，Git 索引字节未变。是否真实隔离复审上下文仍由宿主负责。

## 证据边界

- 复审门槛可以脚本化测试，独立判断仍需真实宿主提供。
- 进程重启和[受控试验](../benchmark/results/README.zh-CN.md)中的会话中断覆盖了续跑，无法代表所有宿主的自动上下文压缩。
- 多文件写回存在中间状态。进程异常测试不涵盖断电、磁盘损坏或远程文件系统。
- Hook 启动器实测只说明命令本身的行为，宿主是否强制执行需另外验证。
- `npm run build` 检查打包清单，冒烟测试负责真实安装和交付。两者都不会发布。

### 简单来说

先看当前平台实际跑了哪些检查，再看每个修改组和候选的证据。宿主能加载插件，并不保证它具备隔离、验收和写回能力。
