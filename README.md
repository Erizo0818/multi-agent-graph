# MAG (Multi-Agent Graph)

MAG 是一个 Orca 插件。它在右侧栏用一张竖向的图显示一次编排（Run）：协调者在最左一列，每个 worker 一列，行按时间排序。图的画法类似 Git Graph。

## 图上有什么

- 线的颜色表示 worker。节点的颜色表示状态：运行中蓝色，完成绿色，失败红色，受阻琥珀色，等待青色，已停止灰色虚线。
- 默认展开到「轮」。一次派发到一次报告是一轮，是一个节点。
- 点 worker 的节点，展开成「步骤」。一步是一段思考加上它后面的工具调用。
- 点一个步骤，看这一步的工具调用。`detail` 开关一次展开全部。
- 顶部有两个下拉：Run（默认最新）和 Workers（多选，默认全部显示）。
- Run 在运行时，面板跟着 agent 的状态事件刷新。运行中的节点有脉冲，活动的线上有流动的点。

## 结构

| 文件 | 作用 |
| --- | --- |
| `orca-plugin.json` | 清单。执行级别 `trusted-worker`，访问项是 `storage:own` 和 `agent:read`。 |
| `src/worker.ts` | worker。回答面板的请求。自己不开定时器。 |
| `src/orca-cli.ts` | 调用 `orca orchestration … --json`。只允许只读命令。 |
| `src/run-store.ts` | 读一个 Run 的任务和派发，缓存已结束的部分。 |
| `src/protocol.ts` | 面板和 worker 之间的请求类型。 |
| `src/lib/` | 纯函数：时间解析、切步骤、生成行、连线布局、事件匹配和刷新规则。测试在同一目录。 |
| `src/panel.html`、`src/panel.ts` | 面板。HTML 加 SVG，没有依赖，没有构建步骤。 |

## 数据来源

worker 只调用这些只读命令：`run-list`、`run-show`、`task-list`、`dispatch-show`、`inbox`、`worker-read`、`worker-show`、`worker-list`。其他命令会被 `src/orca-cli.ts` 拒绝。插件不联网，不直接读 Orca 的数据库。

## 实时更新

MAG 不用定时器跟踪一个 Run。它订阅 Orca 的 `agent.status.changed` 事件，事件到来后读一次。

- 面板打开时读一次，画出当前状态。
- 收到事件后等 400 毫秒再读。上一次读取没有返回时，不发起下一次；期间来过事件，结束后再读一次。
- 有 worker 在运行时，两次读取至少间隔 3 秒，每次只执行一条 `orca` 命令。所以事件再多，成本也不会超过每 3 秒轮询一次。
- 没有 worker 在运行时，事件用来发现新的 Run：读一次 Run 列表，两次读取至少间隔 5 秒。选中的 Run 在 15 分钟内有过活动时，再读它一次，因为协调者可能还会派发任务。
- 事件可能比 Orca 记下变化的时间早。刚创建的派发、以及事件指向的 worker 没有变化时，2 秒后再读一次，最多连续 5 次。
- 已结束的派发和已结束的 Run 只读一次，之后用缓存。
- 展开的 worker 还在运行时，每 3 秒读一次它的步骤（一条 `worker-read`）。收起或者它结束后停止。
- 运行时间的显示每 5 秒重画一次，不执行命令。
- 刷新按钮重新读取全部内容，用于漏掉事件的情况。
- 面板关闭后，订阅和定时器都结束，没有请求。

事件里的 `paneKey` 或 `sessionId` 能对上某个派发时，`blocked` 和 `waiting` 会立刻显示成对应的颜色，不等下一次读取。

### 轮询模式

订阅失败（没有 `agent:read` 权限）时，面板自动改用轮询。也可以手动切换：

```sh
orca plugin dev request local.mag view.set --data '{"live":"poll"}'
```

轮询模式下，有派发在运行时每 3 秒读一次选中的 Run。全部结束后再用 3 秒的间隔观察 2 分钟，然后降到 30 秒，15 分钟没有变化就停止。Run 列表每 30 秒读一次。把 `live` 设回 `events` 就回到事件模式。

### 排查

面板收到的每个事件和每次读取都写进插件日志：

```sh
orca plugin logs local.mag
```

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
