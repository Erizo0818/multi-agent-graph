# MAG (Multi-Agent Graph)

[English](README.md) | 简体中文

MAG 是一个 Orca 插件。它在右侧栏用一张竖向的图显示一次编排（Run）：协调者在最左一列，每个 worker 一列，行按时间排序。时间默认向下：最早的在最上面，最新的在最下面，和聊天记录的顺序一致。也可以改成向上，像 Git Graph 那样最新的在最上面。

<p><img src="docs/images/graph-zh.png" width="420" alt="MAG 面板显示一次有 5 个 worker 的 Run。线从协调者一列分出，在每次报告时合回。一个 worker 在运行，一个在等待，一个失败后重试，其余都已完成。"></p>

图中的数据都是编造的。

## 安装

### 需要什么

- macOS。插件只在 macOS 上验证过。Linux 和 Windows 现在不支持：插件按命令名 `orca` 和 macOS 的安装路径找 Orca 的命令行，在 Linux 上 `orca` 可能是系统的读屏软件。
- Orca 1.4.308 或更新。这是验证过的版本。
- Orca 的命令行能找到。插件依次试 `orca`、`/opt/homebrew/bin/orca`、`/usr/local/bin/orca` 和 `/Applications/Orca.app/Contents/Resources/bin/orca`。Orca 装在「应用程序」文件夹里就可以。
- Orca 的插件功能开着。关着时先执行 `orca plugin system on`。

### 安装步骤

1. 在终端里执行：

   ```sh
   orca plugin install Erizo0818/multi-agent-graph
   ```

   这一次 Orca 不安装。它列出插件要的访问，并给出一个指纹（`ap1-` 开头）：

   - 在单独的 Node.js 进程里运行插件自己的代码，有你的用户账户在这台机器上的权限。
   - 在插件自己的存储文件夹里存数据。
   - 在 agent 状态变化时收到通知。
   - 读你的项目和工作区，并在它们变化时收到通知（`workspace:read`）。

   插件用这些权限只做四件事：执行只读的 `orca orchestration` 命令、记住面板的设置、跟着 agent 的状态刷新、找出每个 Run 属于哪个项目以及你正在用哪个项目。它不联网，也不改编排和工作区的状态。

2. 确认可以信任后，带上指纹再执行一次：

   ```sh
   orca plugin install Erizo0818/multi-agent-graph --approve <指纹>
   ```

   指纹只对这个版本的这些文件有效。

不写版本时，Orca 安装最新的版本标签（`vX.Y.Z`）。指定版本：

```sh
orca plugin install Erizo0818/multi-agent-graph@v0.1.0
```

装好后插件的 key 是 `erizo0818.mag`。更新和卸载：

```sh
orca plugin update erizo0818.mag
```

```sh
orca plugin uninstall erizo0818.mag
```

新版本的文件不同，所以更新时 Orca 会再要一次批准，做法和安装一样。

## 使用

1. 打开 Orca 右侧栏的 MAG 面板，图标是一个机器人。也可以执行 `orca plugin open erizo0818.mag`。
2. 面板显示最新的一次编排。还没有编排时，面板写「还没有编排 Run」。编排由 Orca 的协调者 agent 创建，比如让一个 agent 用 Orca 的 orchestration 技能把工作分给几个 worker。
3. Run 在运行时，图会跟着更新，不用手动刷新。
4. 点 worker 的节点看它的步骤，点一个步骤看工具调用。图上各部分的含义见下一节。
5. 项目下拉框显示你正在用的项目里的 Run（见「项目」）。箭头按钮切换时间方向，Workers 下拉框选显示哪些 worker。面板的语言跟随 Orca 的界面语言。

下面「方向」「项目」和「语言」三节里的命令用的是 `orca plugin dev request local.mag`，它针对的是开发时加载的插件（见「开发」）。装好的插件用按钮切换方向、用下拉框选项目，语言跟随 Orca。

## 图上有什么

- 线的颜色表示 worker。节点的颜色表示状态：运行中蓝色，完成绿色，失败红色，受阻琥珀色，等待青色，已停止灰色虚线。
- 「创建 Run」在最早的一端。Run 在运行时，最新的一行是「等待 … 的报告」。
- 默认展开到「轮」。一次派发到一次报告是一轮，是一个节点。
- 协调者一列的派发行写出每个 worker 用的 agent、模型和 effort，比如「派发 D、E（codex · gpt-6.3-astra · high）」。三项都相同的 worker 共用一个括号，不同的组之间用「；」隔开。Orca 没有记录的项不写，所以较早的派发可能只有 agent。
- 轮的一行在标签和箭头之间显示它的 agent 的 logo。logo 和 Orca 里画的一样：codex 是 OpenAI，claude 是 Claude，antigravity 是 Antigravity。别的 agent 没有 logo，悬停提示里仍有它的名字。logo 不改颜色，节点仍然用颜色表示状态。
- 轮的标题有悬停提示，里面有 agent、模型、effort 和状态。
- 点 worker 的节点，展开成「步骤」。一步是一段思考加上它后面的工具调用。步骤画在这一轮的后面：时间向下时在它下面，最早的一步在上；时间向上时在它上面，最新的一步在上。
- 面板打开时停在最新的一端，跟着最新的一行。时间向下时这一端是底部，向上时是顶部。滚开去看旧内容后，新增的行和步骤不会移动正在看的行。滚开后点一行，这一行留在原地，步骤从它展开。
- 点一个步骤，看这一步的工具调用。`detail` 开关一次展开全部。
- 顶部的工具栏是一行：项目下拉框（默认当前项目）、Run 下拉框（默认最新）、Workers 下拉框（多选，默认全部显示）、切换时间方向的箭头按钮、刷新按钮和 `detail` 开关。面板窄时收起哪些，见「窄面板」。
- Run 在运行时，面板跟着 agent 的状态事件刷新。运行中的节点有脉冲，活动的线上有顺着时间方向流动的点。

## 子代理

worker 可以启动子代理：Claude 用 `Agent` 工具（旧版本叫 `Task`），Codex 用 `spawn_agent`。在展开的轮里，MAG 把子代理画在启动它们的那一步下面。

<p><img src="docs/images/steps-zh.png" width="420" alt="一轮展开成步骤。启动了两个子代理的那一步下面，每个子代理一行，细线从 worker 的线上分出，在下一步合回。一个子代理显示了它的报告，后面一步展开了它做的工具调用。"></p>

- 一步启动的子代理合成一行，比如「3 个子代理」，后面的用时从第一个开始算到最后一个结果返回。有失败的或还在运行的，用时前面写出来。点这一行，每个子代理展开成一行，写出描述、类型和用时，节点颜色表示状态。点一个子代理，看它返回的报告。`detail` 开关也会展开这些行。
- 细线从 worker 的线上、启动子代理的那一步分出来，在结果返回时所在的那一步合回，最早合回到下一步。并行的子代理是几条并行的细线。
- 后台子代理的行里写「后台」。结果返回之前它一直算运行中：节点有脉冲，细线延伸到最新的一步。
- worker 已经结束，而子代理的结果不在 `worker-read` 返回的记录里时，这一行写「结果不在最近的记录里」，节点是灰色空心圆。这不算失败。
- 子代理自己的消息不算 worker 的步骤，由子代理那一行代表。步骤里的其他工具调用照旧显示。
- 子代理的数据来自本来就要读步骤的那次 `worker-read`，不增加命令，也不需要新的权限。

Orca 在 worker 的转录里为每个子代理记一个 `subagent` 块，并原地更新它：状态、开始和结束的时间、类型和结果。Claude 的块在 `run` 里写着启动它的 `Agent` 调用。Codex 的块就是 `spawn_agent` 在 `agents` 里列出的那个子线程。Codex 的子线程交回结果后如果没有关闭，状态是 `idle`；有结束时间或消息时，MAG 算它完成。没有块时，MAG 用调用本身：Claude 的前台调用带着报告结束，用时取 `durationMs`；Codex 的子线程如果有一次 `wait_agent` 只等它一个，就以那次等待结束。

## 方向

箭头按钮在刷新按钮的左边。箭头指着时间的方向，点一下换方向。换方向后，选中的 Run、展开的轮和打开的步骤都保留，视图回到最新的一端。

也可以用命令改：

```sh
orca plugin dev request local.mag view.set --data '{"dir":"up"}'
```

`dir` 取 `down`（默认）或 `up`。`down` 是最新的在底部，`up` 是最新的在顶部。别的值按 `down`。方向只改变画法：行的 key、泳道的顺序和颜色、`run.rows` 的输出都不变。

## 项目

项目下拉框是工具栏的第一个下拉框。选了一个项目后，Run 下拉框只列出这个项目的 Run，图和 Workers 下拉框也只显示这个项目的 worker。

<p><img src="docs/images/projects-zh.png" width="420" alt="打开的项目下拉框：当前项目（demo-app）、全部项目（4 个 Run），下面是 demo-app、mobile-client 和 infra-tools 及各自的 Run 数。"></p>

- 默认是「当前项目」。它跟着 Orca 里聚焦的工作区：聚焦到另一个项目的工作区，Run 列表跟着变。没有聚焦的工作区，或者聚焦的工作区不属于任何项目时，显示全部项目。
- 「全部项目」列出所有 Run。下面是有 Run 的项目，带 Run 的数量。远程项目还写出主机。
- 选了「全部项目」或某个项目后，选择固定不变，聚焦变了也不变，直到再选「当前项目」。选择不是「当前项目」时，文件夹图标是蓝色。
- 当前项目没有 Run 时，图上写明这一点，并有一个显示全部项目的按钮。
- 选中的 Run 不在列表里时，显示列表里最新的 Run。

### 一个项目的 worker

一个 Run 的 worker 可以分在几个项目里。面板显示一个项目时：

- 图里只画在这个项目里跑的轮。在这里一轮都没有的 worker 没有泳道，协调者一列也没有派给它和它交回的行。标签和颜色不变，所以 C 在哪个项目里都是 C。
- worker 重试或跟进时换到了别的项目，它的泳道仍然显示，只画在这个项目里的那几轮。
- 工作区对不上任何项目的轮，只在「全部项目」下画。
- MAG 还没判断出项目的轮照常画，和还没判断出项目的 Run 照常列出一样。
- Workers 下拉框只列出这个项目的 worker，下面一行写明还有几个 worker 没有列出。
- 先按项目筛选，Workers 下拉框再在剩下的 worker 里选。项目筛选不改你在 Workers 下拉框里的勾选。「显示全部」只显示菜单里列出的 worker；你在别的项目里隐藏的 worker，回到那里时仍然隐藏。
- 页脚仍按整个 Run 统计：任务、轮、用时、在跑的 worker。有轮没画出时，页脚以「整个 Run：」开头，上面单独一行写出没画出的轮数，比如「另有 4 轮在其他项目，没有画出」。这一行会换行，面板窄时也看得到。

选「全部项目」，或者选「当前项目」但没有聚焦的工作区时，显示全部 worker。

也可以用命令选：

```sh
orca plugin dev request local.mag view.set --data '{"project":"all"}'
```

`project` 取 `current`（默认）、`all` 或一个项目的 id。别的值按 `current`。

### Run 属于哪个项目

Orca 不给 Run 记录项目。MAG 用 Run 里 worker 的工作区来判断：`worker-list --full` 给出每个 worker 的工作区（`projection.workspace.id`）和主机（`projection.host`）。

- worker 在哪个项目里跑过，Run 就属于哪个项目。所以 worker 分在两个项目里的 Run 两边都有。
- 还没有 worker 的 Run 属于每个项目，因为还不知道它会在哪里跑。
- worker 都不在已知项目里的 Run 只在「全部项目」里，菜单会写出这类 Run 的数量。旧版 Run 也只在「全部项目」里。
- MAG 还没判断出项目的 Run 属于每个项目，这样加载时列表不会跳。
- 选过的项目 Orca 已经不再列出时，显示当前项目。
- 工作区 id 有两种：worktree 是 `<项目 id>::<路径>`，项目组里的文件夹是 `folder:<id>`。MAG 按这个顺序找项目：在 Orca 的工作区列表里找工作区 id；用 `::` 前面的项目 id；用路径加主机。项目组里的文件夹算一个单独的项目，名字是文件夹的名字。
- 比较路径时 `\` 当作 `/`，去掉末尾的斜杠。Windows 的盘符路径（`C:\…`）不分大小写。主机是 `local`，远程工作区是它的 SSH 连接（`ssh:<名字>`）。路径相同但主机不同，算不同的地方。

### Workers 下拉框里的工作区

Workers 下拉框里，每个 worker 的任务名后面用灰色写出它所在工作区的名字，比如 `feature-login`。MAG 不按工作区筛选。

- 名字用 Orca 工作区列表里的名字。工作区不在列表里时，用工作区 id（`<项目 id>::<路径>`）里路径的最后一段。项目组里的文件夹，id 里没有路径，没有列表时就没有名字。没有名字的 worker 只显示任务名。
- worker 的重试或跟进换了工作区时，显示最近一次派发的工作区。
- 菜单项的悬停提示里有完整路径，远程主机的 worker 还写出主机。
- 菜单窄时先截断工作区名，截到只剩首字和省略号，然后才截断任务名。
- 名字来自 MAG 已经读到的数据：这个 Run 的 `worker-list` 记录和项目下拉框用的工作区列表。不执行额外的命令。

### 成本

- 每个 Run 的 worker 只读一次（1 条 `worker-list`，每次最多 3 个 Run 同时读），结果存进缓存。再次打开面板时只读缓存里没有的 Run。
- 选中的 Run 用本来就要做的那次读取，只在它有新的派发时重新判断。所以 Run 在运行时，筛选不增加命令。
- 判断 Run 属于哪个项目时，同时得到每次派发属于哪个项目，所以只画一个项目的 worker 也不需要命令。
- 刷新按钮会重新判断还有工作没结束的 Run。
- 聚焦变化时 Orca 发出 `workspace.changed`，常常连发几次。面板等最后一次过去 300 毫秒后，读一次聚焦的工作区。工作区和项目列表缓存 30 秒。这些读取直接问 Orca，不执行命令。

没有 `workspace:read` 权限时，菜单里写明这一点，面板显示全部项目。

## 窄面板

### 工具栏

工具栏不会横向滚动，各部分也不会重叠。面板变窄时，先缩短下拉框，文字末尾用省略号。再按面板宽度收起一部分：

| 面板宽度 | 工具栏收起什么 |
| --- | --- |
| 480 像素及以上 | 不收起 |
| 440 到 480 | `detail` 这个词，开关保留 |
| 380 到 440 | Workers 下拉框的文字，图标保留 |
| 320 到 380 | 刷新按钮 |
| 240 到 320 | 项目下拉框的文字，图标保留 |
| 240 以下 | `detail` 开关 |

每一档都包含上一档收起的内容。项目下拉框的文字比 Workers 下拉框的文字和刷新按钮保留得久。Run 下拉框始终保留文字。每个下拉框的悬停提示里有完整的值。打开的菜单至少 260 像素宽（面板够宽时 Workers 下拉框是 340 像素），并且不超出面板。

### 行

一行右边的文字是用时（或调用次数）和时钟。面板窄、泳道多时，行先省掉 agent 的 logo，再省掉这些文字，标题至少留 84 像素，约 6 个汉字加省略号。规则按行的文字宽度定。文字宽度是面板宽度减去左边的图，再减去 22 像素的边距：

| 文字宽度 | 一行显示什么 |
| --- | --- |
| 293 像素及以上 | 全部 |
| 275 到 293 | 除了 agent 的 logo，其他都显示 |
| 218 到 275 | 有用时或调用次数的行不显示时钟。轮的时钟和它的派发行相同 |
| 168 到 218 | 时钟同上一档。轮的用时去掉「运行中」「已取消」这类状态词，状态看节点的颜色 |
| 168 以下 | 只显示标签、箭头和标题，不显示用时、调用次数和时钟 |

每一档都包含上一档省掉的内容。

8 条泳道时，面板宽至少 410 才显示 logo。面板宽 300 是第四档，宽 260 是第五档。省掉的内容都在标题的悬停提示里：完整标题、状态和用时、时钟，轮还有 agent、模型、effort 和状态。派发行没有用时，标题占满文字宽度；放不下时从末尾截断，所以括号里的 agent 最先被省掉，完整的派发行在悬停提示里。文字宽度不到 116 像素时，标题也会少于 84 像素。8 条泳道时这是面板宽不到 233，14 条泳道时是不到 260。

## 语言

面板有中文和英文两套文字。默认跟随 Orca 的界面语言：语言标记以 `zh` 开头时用中文，其他都用英文。Orca 的界面语言设成「跟随系统」、系统语言是英文时，面板是英文。

固定用一种语言：

```sh
orca plugin dev request local.mag view.set --data '{"lang":"zh"}'
```

`lang` 取 `auto`（默认）、`zh` 或 `en`。打开着的面板立刻换语言，已经展开的步骤也换。

不翻译的内容：任务标题、Run 的目标、命令、工具名、agent 自己写的文字。泳道的顺序和颜色不随语言变。

## 结构

| 文件 | 作用 |
| --- | --- |
| `orca-plugin.json` | 清单。执行级别 `trusted-worker`，访问项是 `storage:own`、`agent:read` 和 `workspace:read`。 |
| `src/worker.ts` | worker。回答面板的请求。自己不开定时器。 |
| `src/orca-cli.ts` | 调用 `orca orchestration … --json`。只允许只读命令。 |
| `src/run-store.ts` | 读一个 Run 的任务和派发，缓存已结束的部分。 |
| `src/project-store.ts` | 从 Orca 读聚焦的工作区、工作区列表和项目列表，判断 Run 属于哪些项目。 |
| `src/protocol.ts` | 面板和 worker 之间的请求类型。 |
| `src/lib/` | 纯函数：时间解析、切步骤、生成行、连线布局、画图方向、事件匹配和刷新规则。测试在同一目录。 |
| `src/lib/projects.ts` | 判断 Run 属于哪些项目、筛选 Run 列表的规则。 |
| `src/lib/i18n.ts` | 全部固定文字的中英文对照表。 |
| `src/lib/agent-icons.ts` | agent 的 logo，从 Orca 复制。 |
| `src/panel.html`、`src/panel.ts` | 面板。HTML 加 SVG，没有依赖，没有构建步骤。 |

## agent 的 logo

`src/lib/agent-icons.ts` 里的 agent logo 从 Orca 原样复制（MIT 许可证，Copyright (c) 2026 Lovecast Inc.）。来源和许可证全文在 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。这些 logo 是各自所有者的商标：OpenAI、Anthropic 和 Google。MAG 和它们没有关系，也没有得到它们的认可，只用 logo 表示 worker 用的是哪个 agent。

## 数据来源

worker 只调用这些只读命令：`run-list`、`run-show`、`task-list`、`dispatch-show`、`inbox`、`worker-read`、`worker-show`、`worker-list`。其他命令会被 `src/orca-cli.ts` 拒绝。插件不联网，不直接读 Orca 的数据库。

项目下拉框还用到 Orca 插件接口里的三个只读调用：`workspace.readContext`（聚焦的工作区）、`workspace.list` 和 `project.list`。面板订阅 `workspace.changed` 事件。这些都需要 `workspace:read` 权限。MAG 不用 `workspace:write`，不改工作区和项目。

清单没有在 `contributes.events` 里列出 `workspace.changed`。列在那里的事件由 Orca 发给插件的 worker，并为此启动 worker。面板打开时自己订阅这个事件，和 `agent.status.changed` 一样，所以面板关着时不收事件。

agent、模型和 effort 来自 `worker-show --full` 的 `startOptions.launch.effective`，也就是 worker 实际运行时用的值。某个值在这里为空时用 `launch.requested`，即派发时要求的值。agent 在这之前先试 `startOptions.agent`。

## 实时更新

MAG 不用定时器跟踪一个 Run。它订阅 Orca 的 `agent.status.changed` 事件，事件到来后读一次。

- 面板打开或换一个 Run 时读一次。已结束的 Run 也读：协调者可以在同一个 Run 里继续派发，Orca 不在别处标记这件事。这次读取用 1 条命令核对派发有没有增加或变化，没有就继续用缓存。
- 收到事件后等 400 毫秒再读。上一次读取没有返回时，不发起下一次；期间来过事件，结束后再读一次。
- 有 worker 在运行时，两次读取至少间隔 3 秒，每次只执行一条 `orca` 命令。所以事件再多，成本也不会超过每 3 秒轮询一次。
- 没有 worker 在运行时，事件用来发现新的 Run：读一次 Run 列表，两次读取至少间隔 15 秒。Orca 里任何 agent 在工作都会发事件，所以这个间隔比较长。选中的 Run 在 15 分钟内有过活动时，再读它一次，因为协调者可能还会派发任务。
- 停了更久的 Run 也可能被继续。有事件时每 60 秒最多核对它一次（1 条命令）。一串事件的最后一个离上次核对不到 60 秒时，到时间后补读一次。所以继续的 Run 最晚约 75 秒后跟上，前提是那之后还有 agent 事件；没有任何事件时要等手动刷新或重新打开面板。
- 选中的 Run 在 2 分钟内有过变化时，间隔仍然是 3 秒。只剩未派发的任务、超过 2 分钟没有变化的 Run，间隔是 15 秒，每次读一条命令。
- 事件可能比 Orca 记下变化的时间早。刚创建的派发、以及事件指向的 worker 没有变化时，2 秒后再读一次，最多连续 5 次。
- 已结束的派发只读一次详情和步骤，之后用缓存。已结束的 Run 不重读这些，只按上面的规则核对。
- 展开的 worker 还在运行时，每 3 秒读一次它的步骤（一条 `worker-read`）。收起或者它结束后停止。
- 运行时间的显示每 5 秒重画一次，不执行命令。
- 运行中节点的脉冲和线上的点由一个 300 毫秒的定时器推动，一轮 5 步，不执行命令。没有运行中的节点时定时器停止。这里不用 CSS 动画，原因见「实测」。
- 刷新按钮重新读取全部内容，用于漏掉事件的情况。
- 面板关闭后，订阅和定时器都结束，没有请求。

事件能对上某个派发时，`blocked` 和 `waiting` 会立刻显示成对应的颜色，不等下一次读取。

对上的规则：聊天类型的 worker，事件的 `paneKey` 是 `structured-agent-session-<Orca 会话 id>:<后缀>`。其中的 Orca 会话 id 等于派发的 `assignee_orca_session_id`。完整的 `paneKey` 对不上（后缀不同），事件的 `sessionId` 也对不上（它是 agent 自己的会话 id，第一个事件里没有）。

### 实测

2026-12-14 在 Orca 1.4.308 上跑了一次真实编排：协调者和 3 个 worker 都是 Antigravity 聊天会话，A、B 并行，C 依赖它们。

- 聊天类型的 worker 会触发 `agent.status.changed`。从发出提示词到全部任务结束的 148 秒里收到 40 个事件，协调者和 worker 各 20 个。记录到 4 分 26 秒时共 53 个。
- 53 个事件里 worker 的有 26 个，其中 24 个对上了派发。没对上的 2 个是 B 和 C 各自的第一个事件，它们比读到派发的时间早。
- 事件几乎都是重复的 `working`。任务完成是靠这些重复事件触发的读取看到的，延迟约 1 秒。worker 自己的 `done` 事件晚得多（A、B 晚几秒，C 晚 2 分钟），所以不能只在状态变化时才读。
- 命令数：整个 Run 平均每分钟 25 条 `orca` 命令（含展开时的 `worker-read`），和每 3 秒轮询大致相同。29 次事件触发的读取里有 9 次读到了变化。事件模式省的是空闲时的命令：没有 agent 工作时是 0 条。
- 打开面板是 2 条命令：Run 列表 1 条，核对选中的 Run 1 条。没有 Run 在运行、但 Orca 里有 agent 在工作时，每分钟最多 4 条 `run-list` 加 1 条 `worker-list`。这两个数是用合成事件量的。
- 每条 `orca` 命令约 0.24 秒 CPU、约 120 MB 内存峰值，进程很快退出。A、B 运行且不展开时，这些命令合计约占一个核的 11%；插件 worker 进程本身约 0.1%。
- 面板隐藏后没有请求。把右侧栏切到别的插件后，MAG 面板的渲染进程在 3 秒内退出，Orca 报告没有东西在听 `agent.status.changed`，66 秒里插件没有执行命令。切回来时面板重新加载，读一次。这一项是在 Run 已结束时用合成事件测的。
- 最初的 CSS 动画每帧重画：只要有运行中的节点，面板的渲染进程约占 11% 到 13%，GPU 进程约占 18% 到 22%。改成 300 毫秒走一步后，同样的画面是约 1.8% 和约 2.2%（让已结束的节点临时显示成运行中测得，不是真实 Run）。

### 轮询模式

订阅失败（没有 `agent:read` 权限）时，面板自动改用轮询。也可以手动切换：

```sh
orca plugin dev request local.mag view.set --data '{"live":"poll"}'
```

轮询模式下，有派发在运行时每 3 秒读一次选中的 Run。全部结束后再用 3 秒的间隔观察 2 分钟，然后降到 30 秒，15 分钟没有变化就停止。停止后每分钟仍核对一次（1 条命令），发现新的派发就恢复轮询。Run 列表每 30 秒读一次。把 `live` 设回 `events` 就回到事件模式。

### 排查

每次读取都写进插件日志，带原因和是否读到变化：

```sh
orca plugin logs local.mag
```

事件默认只记对上了当前 Run 的 worker 的那些，一行只有状态和派发 id。Orca 里所有 agent 的事件都会送到面板，包括和编排无关的 agent，所以完整的事件行（pane key、会话 id、workspace id）默认不记。排查事件问题时打开调试开关，用完关掉：

```sh
orca plugin dev request local.mag view.set --data '{"debug":true}'
```

```sh
orca plugin dev request local.mag view.set --data '{"debug":false}'
```

## 已知限制

- `worker-read` 只能读到最近 50 条记录。更早的步骤取不到时，图上有一行说明。
- 子代理只用合成的转录和测试页验证过。现有的 Run 里没有用到子代理的，格式按 Orca 的源码实现。
- Orca 在子代理启动的位置原地更新它的块。那个位置早于最近 50 条记录时，MAG 看不到更新；这个子代理即使已经结束，在 worker 结束后也显示「结果不在最近的记录里」。
- 后台子代理的报告是 Orca 保存的那部分，最多 512 个字符。前台子代理的报告最多 1200 个字符。
- 子代理再启动的子代理不画。
- 子代理自己的消息也算在 50 条记录里。子代理多的 worker 更早丢掉前面的步骤，也更常出现「结果不在最近的记录里」。
- 面板会保存已结束 worker 的步骤。这个版本之前保存的步骤没有子代理。面板不重读它们，因为重读只能拿到最近 50 条记录，可能丢掉步骤。
- 没有结构化记录的 worker（终端类型）只能显示到轮。
- Orca 会删除结束超过 24 小时的 Run。被删除的 Run 不再出现在列表里。
- Orca 不记录 Run 是否结束。全部任务完成后 2 分钟内，页脚写「没有 worker 在跑」；之后才写「已结束」。
- `blocked` 和 `waiting` 的节点颜色只用合成事件和测试验证过，真实运行里还没有出现过这两种状态。
- 终端类型的 worker 是否触发事件、事件能否对上派发，没有验证过。对不上时事件仍然触发读取，只是没有即时的颜色提示。
- 项目筛选验证过的部分：真实 `worker-list` 记录里的工作区 id（本地 worktree 和项目组里的文件夹）、测试、用合成数据的测试页。在真实 Orca 上授予权限后读取工作区和项目列表，还没有验证过。远程（`ssh:`）工作区和 Windows 路径只用测试验证过。
- 还没有 worker 的新 Run 属于每个项目。它的第一个 worker 在另一个项目里启动后，下次读这个 Run 时它离开列表，面板改为显示列表里最新的 Run。
- 加入工作区名之前就被面板缓存的已结束 Run，面板再次显示它时会完整重读一次：1 条 `worker-list`，每次派发最多 1 条 `worker-show`。在记录每次派发的项目之前就判断过项目的 Run，会再判断一次：1 条 `worker-list`。
- 只有选中的 Run 或者按刷新按钮时才会重新判断项目。没被选中的 Run 后来在另一个项目里启动了 worker，要刷新后才出现在那个项目里。
- 运行时间的文字原地更新，菜单内容不变时不重建。图的内容真的变了（新的一轮、新的步骤、状态变化）时，整张图仍然重建一次，这一刻键盘焦点会丢。

## 开发

```sh
orca plugin validate .
orca plugin test .
orca plugin dev load .
```

第一次 `dev load` 会返回 `approval_required`，并列出访问项和指纹。确认访问项后，加 `--approve <指纹>` 再执行一次。

README 里的图在 `docs/images/`，用的是编造的数据。Orca 从 GitHub 安装插件时会复制仓库里除 `.git` 外的所有文件，所以安装好的插件里也有这些图（约 0.85 MB）。插件不加载它们。

### 类型检查

Orca 的类型定义不在仓库里。先把它们写进 `.orca/types`（`dev load` 也会写）：

```sh
orca plugin types .
```

插件没有自己的 `node_modules`。类型检查借用一个装有 `typescript` 和 `@types/node` 的 `node_modules`，比如一份装过依赖的 Orca 源码。worker 用到 `process` 和 `node:child_process`，所以需要 Node 的类型。把 `ORCA_SRC` 换成那份源码的路径：

```sh
ORCA_SRC=/path/to/orca
"$ORCA_SRC/node_modules/.bin/tsc" -p tsconfig.json --noEmit --skipLibCheck \
  --typeRoots ".orca/types,$ORCA_SRC/node_modules/@types" \
  --types "orca,orca-host,orca-frame,orca-worker,orca-services,orca-testing,node"
```

没有输出、退出码是 0 就是通过。只执行 `tsc -p tsconfig.json --noEmit` 会报找不到 `process`，因为 `.orca/types` 里没有 Node 的类型。

只验证取数时用 `orca plugin dev request`，它不改变 Orca 的界面：

```sh
orca plugin dev request local.mag diag
```

```sh
orca plugin dev request local.mag run.rows --data '{"runId":"<run_id>"}'
```

`run.rows` 的行按时间正序输出，最早的在前，不随面板的方向变。它默认输出中文，因为 worker 读不到 Orca 的界面语言。加 `"lang":"en"` 输出英文。

`orca plugin shot` 和 `orca plugin open` 会把右侧栏切到这个面板。

## 许可证

MIT，见 [LICENSE](LICENSE)。agent 的 logo 不在这个许可证之内：它们来自 Orca，按 Orca 自己的 MIT 许可证使用，并且仍是各自所有者的商标（见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)）。
