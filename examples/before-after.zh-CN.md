# 修复一个把加法写成减法的函数

[English](before-after.md) · **简体中文**

准备好 Node.js 22 或更高版本、npm 和 Git。在可信的源码目录中运行以下命令。

```sh
npm run smoke:package
```

[示例脚本](../scripts/smoke-package.mjs)会创建临时用户目录、独立的包缓存和一个 Git 项目。它先离线安装本地打包的版本，确认重复更新不会修改安装内容，再清空临时缓存，检查技能能否找到引擎。演示结束后，脚本会卸载程序，核对报告仍可读取，最后清理临时目录。

## 复现问题

项目里的 `sum(2, 3)` 应该返回 `5`，实际却返回了 `-1`。修复只需要改动一个运算符。

```diff
-exports.sum = (a, b) => a - b
+exports.sum = (a, b) => a + b
```

脚本用同一份补丁演示两种结果。

- **没有写入权限时**，引擎保留候选补丁。脚本检查补丁内容，再明确放弃这个候选。
- **获得授权后**，脚本新建任务，在另一个进程里继续任务，验证修复并写回项目。

两次运行都会检查暂存的代码、尚未暂存的用户注释和未跟踪的笔记，确认它们保持原样。

## 验证修复

脚本在临时副本中执行下面的断言。

```js
const assert = require('node:assert/strict')
assert.equal(require('./calc.js').sum(2, 3), 5)
```

原始实现应当失败，修复后应当通过。写回前，最终组合还要再通过一次检查。测试脚本不会写入目标项目。这个断言只验证示例中的求和行为，实际项目需要自己的回归测试。

此示例仅为这段独立代码授予本机执行权限。在具备受限执行条件的 Linux 环境中，可以设置 `PIT_STOP_REQUIRE_RESTRICTED=1`，再用受限环境验证一次完整修复。

## 在自己的项目里查看结果

示例结束后，临时项目会被清理。要查看自己的任务，请在可信的源码目录中把 `RUN` 和 `PROJECT` 换成实际的运行编号和原项目路径，把 `sum` 换成要查看的修改组编号。

```sh
node bin/pit-stop.mjs report RUN --project PROJECT --markdown
node bin/pit-stop.mjs show RUN sum --project PROJECT
node bin/pit-stop.mjs patch RUN sum --project PROJECT
```

具备受限执行环境并已获得相应授权时，可以重新验证或应用候选补丁。

```sh
node bin/pit-stop.mjs recheck RUN sum --project PROJECT --grant execute
node bin/pit-stop.mjs apply RUN sum --project PROJECT --grant execute,write
```

执行、复审或文件属性检查无法完成时，报告会说明原因。补齐条件后再验证。如果复审凭据发生变化，需要重新复审。只有确定要放弃补丁时，才使用 `drop RUN sum`。
