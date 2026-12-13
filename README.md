# MAG (Multi-Agent Graph)

MAG 是一个 Orca 插件。它在右侧栏用一张竖向的图显示一次编排（Run）：协调者在最左一列，每个 worker 一列，行按时间排序。图的画法类似 Git Graph。

## 图上有什么

- 线的颜色表示 worker。节点的颜色表示状态：运行中蓝色，完成绿色，失败红色，受阻琥珀色，等待青色，已停止灰色虚线。
- 默认展开到「轮」。一次派发到一次报告是一轮，是一个节点。
- 点 worker 的节点，展开成「步骤」。一步是一段思考加上它后面的工具调用。
- 点一个步骤，看这一步的工具调用。`detail` 开关一次展开全部。
- 顶部有两个下拉：Run（默认最新）和 Workers（多选，默认全部显示）。
- Run 在运行时，面板自动刷新。运行中的节点有脉冲，活动的线上有流动的点。

## 结构

| 文件 | 作用 |
| --- | --- |
| `orca-plugin.json` | 清单。执行级别 `trusted-worker`，访问项只有 `storage:own`。 |
| `src/worker.ts` | worker。回答面板的请求。自己不开定时器。 |
| `src/orca-cli.ts` | 调用 `orca orchestration … --json`。只允许只读命令。 |
| `src/run-store.ts` | 读一个 Run 的任务和派发，缓存已结束的部分。 |
| `src/protocol.ts` | 面板和 worker 之间的请求类型。 |
| `src/lib/` | 纯函数：时间解析、切步骤、生成行、连线布局、轮询间隔。测试在同一目录。 |
| `src/panel.html`、`src/panel.ts` | 面板。HTML 加 SVG，没有依赖，没有构建步骤。 |

## 数据来源

worker 只调用这些只读命令：`run-list`、`run-show`、`task-list`、`dispatch-show`、`inbox`、`worker-read`、`worker-show`、`worker-list`。其他命令会被 `src/orca-cli.ts` 拒绝。插件不联网，不直接读 Orca 的数据库。

## 轮询

- 轮询由面板的定时器驱动。面板关闭后没有请求。
- 只轮询选中的 Run。有派发在运行时，每 3 秒一次，每次只执行一条 `orca` 命令。
- 全部派发结束后，再用 3 秒的间隔观察 2 分钟，然后降到 30 秒。15 分钟没有变化就停止。原因是 Run 自己没有状态字段，协调者可能在两批派发之间停顿。
- 已结束的派发和已结束的 Run 只读一次，之后用缓存。
- `worker-read` 只用于已展开并且还在运行的 worker。
- Run 列表在面板打开时、手动刷新时、以及面板打开期间每 30 秒读一次。

## 已知限制

- `worker-read` 只能读到最近 50 条记录。更早的步骤取不到时，图上有一行说明。
- 没有结构化记录的 worker（终端类型）只能显示到轮。
- Orca 会删除结束超过 24 小时的 Run。被删除的 Run 不再出现在列表里。

## 开发

```sh
orca plugin validate .
orca plugin test .
orca plugin dev load .
```

第一次 `dev load` 会返回 `approval_required`，并列出访问项和指纹。确认访问项后，加 `--approve <指纹>` 再执行一次。

只验证取数时用 `orca plugin dev request`，它不改变 Orca 的界面：

```sh
orca plugin dev request local.mag diag
```

```sh
orca plugin dev request local.mag run.rows --data '{"runId":"<run_id>"}'
```

`orca plugin shot` 和 `orca plugin open` 会把右侧栏切到这个面板。
