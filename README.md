# MAG (Multi-Agent Graph)

English | [简体中文](README.zh-CN.md)

MAG is an Orca plugin. It shows one orchestration (a Run) as a vertical graph in Orca's right sidebar. The coordinator is the leftmost column, each worker has its own column, and the rows are in time order. By default, time runs down: the oldest row is at the top and the newest at the bottom, the same order as a chat. You can turn it up, so that the newest row is at the top, as in Git Graph.

<p><img src="docs/images/graph-en.png" width="420" alt="The MAG panel showing a Run with five workers. Lines fork from the coordinator column and merge back at each report. One worker runs, one waits, one has failed and was retried, and the rest are done."></p>

The pictures use made-up data.

## Install

### Requirements

- macOS. The plugin is tested only on macOS. Linux and Windows are not supported yet: the plugin looks for the Orca CLI by the command name `orca` and by the macOS install paths. On Linux, `orca` can be the system screen reader.
- Orca 1.4.308 or newer. This is the tested version.
- The Orca CLI must be found. The plugin tries `orca`, `/opt/homebrew/bin/orca`, `/usr/local/bin/orca` and `/Applications/Orca.app/Contents/Resources/bin/orca`, in this order. Orca in the Applications folder is enough.
- Orca plugins must be on. If they are off, run `orca plugin system on` first.

### Steps

1. Run this in a terminal:

   ```sh
   orca plugin install Erizo0818/multi-agent-graph
   ```

   This first time, Orca does not install anything. It lists the access that the plugin asks for, and gives a fingerprint that starts with `ap1-`. The plugin asks to:

   - Run its own code in a separate Node.js process, with the permissions of your user account on this machine.
   - Store data in its own storage folder.
   - Get a notice when the status of an agent changes.
   - Read your projects and workspaces, and get a notice when they change (`workspace:read`).

   The plugin uses this access for four things only: it runs read-only `orca orchestration` commands, it remembers the panel settings, it refreshes when the status of an agent changes, and it finds the project of each Run and the project that you work in. It does not use the network, and it does not change the state of an orchestration or of a workspace.

2. When you trust the plugin, run the command again with the fingerprint:

   ```sh
   orca plugin install Erizo0818/multi-agent-graph --approve <fingerprint>
   ```

   The fingerprint is valid only for these files of this version.

Without a version, Orca installs the newest version tag (`vX.Y.Z`). To install a given version:

```sh
orca plugin install Erizo0818/multi-agent-graph@v0.1.0
```

After the install, the plugin key is `erizo0818.mag`. To update and to uninstall:

```sh
orca plugin update erizo0818.mag
```

```sh
orca plugin uninstall erizo0818.mag
```

A new version has different files. So on an update, Orca asks for approval again, the same way as on the install.

## Use

1. Open the MAG panel in Orca's right sidebar. Its icon is a robot. You can also run `orca plugin open erizo0818.mag`.
2. The panel shows the newest orchestration. When there is none yet, the panel says "No orchestration Run yet". An Orca coordinator agent makes an orchestration, for example when you ask an agent to use Orca's orchestration skill to split work across a few workers.
3. While a Run is running, the graph updates by itself. You do not need to refresh it.
4. Click the node of a worker to see its steps. Click a step to see its tool calls. The next section tells what each part of the graph means.
5. The project menu shows the Runs of the project that you work in (see "Projects"). The arrow button turns the time direction. The Workers menu selects the workers to show. The panel language follows the interface language of Orca.

The commands in "Direction", "Projects" and "Language" below use `orca plugin dev request local.mag`. These commands act on a plugin that is loaded for development (see "Development"). For an installed plugin, use the arrow button and the project menu; the language follows Orca.

## What the graph shows

- The line colour tells the worker. The node colour tells the status: running is blue, done is green, failed is red, blocked is amber, waiting is cyan, and stopped is a grey dashed circle.
- "Run created" is at the oldest end. While a Run is running, the newest row is "Waiting for …".
- By default, the graph shows rounds. A round goes from one dispatch to one report, and it is one node.
- A dispatch row in the coordinator column names the agent, model and effort of each worker, for example "Dispatch D, E (codex · gpt-6.3-astra · high)". Workers with the same three values share one bracket, and a semicolon separates the groups. The panel leaves out each value that Orca did not record, so an older dispatch can show only the agent.
- A round row shows the logo of its agent between the tag and the arrow. The logos are the ones Orca draws: OpenAI for codex, Claude for claude, and Antigravity for antigravity. Other agents get no logo; the tooltip still names them. A logo is never tinted, so the node keeps the status colour.
- The title of a round has a tooltip with the agent, model, effort and status.
- Click the node of a worker to expand it into steps. A step is a stretch of thinking and the tool calls after it. The steps are on the later side of their round: below it when time runs down, with the oldest step first; above it when time runs up, with the newest step first.
- When the panel opens, it stays at the newest end and follows the newest row. This end is the bottom when time runs down, and the top when time runs up. After you scroll away to read older rows, new rows and steps do not move the row that you read. If you click a row after you scroll away, that row stays in place and its steps expand from it.
- Click a step to see its tool calls. The `detail` switch expands all of them at once.
- The toolbar at the top is one row: the project menu (the current project by default), the Run menu (the newest by default), the Workers menu (more than one choice, all shown by default), the arrow button that turns the time direction, the refresh button, and the `detail` switch. "Narrow panel" tells what a narrow panel hides.
- While a Run is running, the panel refreshes on agent status events. Running nodes pulse, and dots move along the active lines in the direction of time.

## Subagents

A worker can start subagents: Claude with the `Agent` tool (`Task` in older versions), Codex with `spawn_agent`. In an expanded round, MAG draws them under the step that started them.

<p><img src="docs/images/steps-en.png" width="420" alt="A round expanded into its steps. A step that started two subagents has a row for each subagent, with thin lines that leave the worker's line and come back at the next step. One subagent shows its report, and a later step shows the tool calls it made."></p>

- The subagents of one step are one row, for example "3 subagents", with the time from the first start to the last result. When one failed or still runs, the row says so before the time. Click the row to show one row for each subagent, with its description, its type and its duration. The node colour gives its status. Click a subagent to see the report that it returned. The `detail` switch expands these rows too.
- A thin line leaves the worker's line at the step that started the subagents. It comes back at the step during which the result came back, and at the earliest at the next step. Parallel subagents have parallel thin lines.
- A background subagent says "background" in its row. It runs until its result comes back: its node pulses, and its line goes on to the newest step.
- When the worker has ended and the result of a subagent is not in the records that `worker-read` returns, the row says "Result not in the recent records", and the node is a grey circle. This is not a failure.
- The messages of a subagent itself are not steps of the worker. Its row stands for them. The other tool calls of a step show as before.
- The subagents come from the `worker-read` that reads the steps anyway. They add no command and no access.

Orca keeps a `subagent` block for each subagent in the worker's transcript, and changes it in place: its state, when it started and settled, its type and its result. A Claude block names the `Agent` call in `run`. A Codex block is the child that `spawn_agent` lists in its `agents`. A Codex child that answered and stays open is `idle`; MAG counts it as done once it has an end or a message. Without a block, MAG uses the call: a foreground Claude call ends with its report, and `durationMs` gives its time; a Codex child that a `wait_agent` waited for alone ends with that wait.

## Direction

The arrow button is to the left of the refresh button. The arrow points in the direction of time. Click it to turn the direction. The selected Run, the expanded rounds and the open steps stay, and the view goes back to the newest end.

You can also change it with a command:

```sh
orca plugin dev request local.mag view.set --data '{"dir":"up"}'
```

`dir` is `down` (the default) or `up`. `down` puts the newest row at the bottom, and `up` puts it at the top. Other values count as `down`. The direction changes only the drawing: the row keys, the lane order and colours, and the output of `run.rows` stay the same.

## Projects

The project menu is the first menu of the toolbar. When it shows one project, the Run menu lists only the Runs of that project, and the graph and the Workers menu show only the workers of that project.

<p><img src="docs/images/projects-en.png" width="420" alt="The open project menu: Current project (demo-app), All projects with 4 Runs, then demo-app, mobile-client and infra-tools with their Run counts."></p>

- "Current project" is the default. It follows the workspace that is focused in Orca: when you focus a workspace of another project, the Run list changes. When no workspace is focused, or the focused workspace is in no project, the panel shows all projects.
- "All projects" lists every Run. Under it are the projects that have Runs, with the Run count. A remote project also shows its host.
- A choice of "All projects" or of a project stays, also when the focus changes, until you choose "Current project" again. While the choice is not "Current project", the folder icon is blue.
- When the current project has no Run, the graph says so, with a button that shows all projects.
- When the selected Run is not in the list, the panel shows the newest Run of the list.

### Workers of a project

A Run can have workers in more than one project. When the panel shows one project:

- The graph draws only the rounds that ran in this project. A worker with no round here has no lane, and the coordinator column has no dispatch or report rows for it. Tags and colours do not change, so worker C is still C in every project.
- When a worker moved to another project for a retry or a follow-up, its lane stays and has only its rounds in this project.
- A round whose workspace is in no known project is drawn only under "All projects".
- A round that MAG has not placed yet is drawn, as a Run that is not placed yet is listed.
- The Workers menu lists only the workers of this project. A line under them says how many workers it leaves out.
- The project filter comes first; the Workers menu chooses among the workers that are left. The filter does not change your choices in the Workers menu. "Show all" shows the workers that the menu lists, and a worker that you hid in another project stays hidden there.
- The footer still counts the whole Run: tasks, rounds, the time, and the running workers. When rounds are left out, it starts with "Whole Run:", and a line above it gives their number, for example "4 more rounds in other projects, not drawn". That line wraps, so a narrow panel shows it too.

Under "All projects", and under "Current project" when no workspace is focused, the panel shows every worker.

You can also choose with a command:

```sh
orca plugin dev request local.mag view.set --data '{"project":"all"}'
```

`project` is `current` (the default), `all`, or the id of a project. Other values count as `current`.

### Where a Run belongs

Orca does not record a project for a Run. MAG uses the workspaces of its workers: `worker-list --full` gives each worker its workspace (`projection.workspace.id`) and its host (`projection.host`).

- A Run is in each project that one of its workers ran in. So a Run with workers in two projects is in both.
- A Run with no worker yet is in every project, because it is not known yet where it will run.
- A Run whose workers are in no known project is only under "All projects". The menu counts these Runs. The legacy Run is also only under "All projects".
- While MAG has not placed a Run yet, the Run is in every project, so the list does not jump while the places load.
- When you chose a project that Orca no longer lists, the panel shows the current project.
- A workspace id is `<project id>::<path>` for a worktree, and `folder:<id>` for a folder in a project group. MAG looks for the project in this order: the workspace id in Orca's workspace list; the project id before `::`; the path and the host. A folder in a project group counts as a project of its own, with the name of the folder.
- Paths compare with `\` as `/` and without a trailing slash. A Windows drive path (`C:\…`) ignores case. The host is `local`, or the SSH connection for a remote workspace (`ssh:<name>`); a workspace on another host is a different place, also with the same path.

### Workspaces in the Workers menu

Each worker in the Workers menu shows, in grey after its task, the name of the workspace it runs in, for example `feature-login`. MAG does not filter by workspace.

- The name is the one in Orca's workspace list. When the workspace is not in the list, the name is the last folder of the path in the workspace id (`<project id>::<path>`). A folder in a project group has no path in its id, so without the list it gets no name. A worker with no name shows only its task.
- When a retry or follow-up of a worker ran in another workspace, the menu shows the workspace of the newest dispatch.
- The tooltip of the item has the full path. For a remote worker, it also has the host.
- When the menu is narrow, the workspace name is cut first, down to its first letter and an ellipsis, and only then the task.
- The names come from data that MAG already reads: the `worker-list` rows of the Run and the workspace list of the project menu. They cost no command.

### Cost

- MAG reads the workers of each Run once (1 `worker-list`, 3 Runs at a time) and keeps the place in the cache. Opening the panel again reads only Runs that are not in the cache.
- For the selected Run, MAG uses the read that it does anyway. It places the Run again only when the Run has a new dispatch. So the filter adds no command while a Run is running.
- The place of a Run also gives the project of each dispatch, so drawing the workers of one project costs no command.
- The refresh button places again the Runs that still have work open.
- When the focus changes, Orca sends `workspace.changed`, often a few times. The panel waits 300 milliseconds after the last one, and then reads the focused workspace. The workspace and project lists are cached for 30 seconds. These reads go to Orca itself and run no command.

Without the `workspace:read` access, the menu says so and the panel shows all projects.

## Narrow panel

### Toolbar

The toolbar never scrolls sideways and its parts never overlap. When the panel is narrow, the menus get shorter first, and their text ends with an ellipsis. Then the toolbar hides parts, by panel width:

| Panel width | What the toolbar hides |
| --- | --- |
| 480 pixels or more | Nothing |
| 440 to 480 | The word `detail`. The switch stays |
| 380 to 440 | The text of the Workers menu. Its icon stays |
| 320 to 380 | The refresh button |
| 240 to 320 | The text of the project menu. Its icon stays |
| Less than 240 | The `detail` switch |

Each tier also hides what the tiers above it hide. The project menu keeps its text longer than the Workers menu and the refresh button. The Run menu always keeps its text. The tooltip of each menu has its full value. A menu that opens is at least 260 pixels wide (the Workers menu 340 pixels, when the panel has room) and stays inside the panel.

### Rows

The text on the right of a row is the duration (or the call count) and the clock. When the panel is narrow and has many lanes, a row drops the agent logo first, and then these texts. It keeps at least 84 pixels for the title, which is about 6 Chinese characters and an ellipsis. The rules use the text width of the row: the panel width, minus the graph on the left, minus 22 pixels of padding.

| Text width | What a row shows |
| --- | --- |
| 293 pixels or more | Everything |
| 275 to 293 | Everything but the agent logo |
| 218 to 275 | Rows with a duration or a call count drop the clock. A round has the same clock as its dispatch row |
| 168 to 218 | The clock as in the tier above. The duration of a round drops the status word, such as "Running" or "Cancelled"; the node colour shows the status |
| Less than 168 | Only the tag, the arrow and the title. No duration, call count or clock |

Each tier also drops what the tiers above it drop.

With 8 lanes, the panel must be at least 410 pixels wide to show the logos. A panel that is 300 pixels wide is in the fourth tier, and one that is 260 pixels wide is in the fifth. The tooltip of the title has everything that a row drops: the full title, the status and duration, and the clock; for a round, also the agent, model, effort and status. A dispatch row has no duration, so its title gets all of the text width. When the title does not fit, the panel cuts it at the end, so the bracket with the agent goes first; the tooltip has the full row. When the text width is less than 116 pixels, the title also gets less than 84 pixels. With 8 lanes, this is a panel narrower than 233 pixels; with 14 lanes, narrower than 260 pixels.

## Language

The panel has Chinese and English text. By default, it follows the interface language of Orca: a language tag that starts with `zh` gives Chinese, and all other tags give English. When the interface language of Orca follows the system and the system language is English, the panel is in English.

To keep one language:

```sh
orca plugin dev request local.mag view.set --data '{"lang":"zh"}'
```

`lang` is `auto` (the default), `zh` or `en`. An open panel changes the language at once, also in the steps that are already expanded.

These are not translated: task titles, the Run objective, commands, tool names, and the text that the agents write. The lane order and colours do not change with the language.

## Structure

| File | What it does |
| --- | --- |
| `orca-plugin.json` | The manifest. The execution level is `trusted-worker`, and the access is `storage:own`, `agent:read` and `workspace:read`. |
| `src/worker.ts` | The worker. It answers the requests of the panel. It has no timer of its own. |
| `src/orca-cli.ts` | Calls `orca orchestration … --json`. It allows only read-only commands. |
| `src/run-store.ts` | Reads the tasks and dispatches of a Run, and caches the parts that have ended. |
| `src/project-store.ts` | Reads the focused workspace and the workspace and project lists from Orca, and places Runs in projects. |
| `src/protocol.ts` | The request types between the panel and the worker. |
| `src/lib/` | Pure functions: time parsing, steps, rows, line layout, the drawing direction, event matching and the refresh rules. The tests are in the same folder. |
| `src/lib/projects.ts` | The rules that place a Run in projects and filter the Run list. |
| `src/lib/i18n.ts` | The Chinese and English tables of all fixed text. |
| `src/lib/agent-icons.ts` | The agent logos, copied from Orca. |
| `src/panel.html`, `src/panel.ts` | The panel. HTML and SVG, with no dependencies and no build step. |

## Agent logos

The agent logos in `src/lib/agent-icons.ts` are copied without changes from Orca (MIT License, Copyright (c) 2026 Lovecast Inc.). [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) has the source and the licence text. The logos are trademarks of their owners: OpenAI, Anthropic and Google. MAG is not affiliated with them or endorsed by them, and shows the logos only to tell which agent a worker runs.

## Data source

The worker calls only these read-only commands: `run-list`, `run-show`, `task-list`, `dispatch-show`, `inbox`, `worker-read`, `worker-show`, `worker-list`. `src/orca-cli.ts` refuses all other commands. The plugin does not use the network, and it does not read the Orca database directly.

For the project menu, MAG also uses three read-only calls of the Orca plugin API: `workspace.readContext` (the focused workspace), `workspace.list` and `project.list`. The panel subscribes to the event `workspace.changed`. These need the `workspace:read` access. MAG does not use `workspace:write`, and it does not change a workspace or a project.

The manifest does not list `workspace.changed` under `contributes.events`. Orca delivers the events listed there to the plugin worker, and starts the worker for them. The panel subscribes to the event itself while it is open, as it does for `agent.status.changed`, so a closed panel gets no events.

The agent, model and effort come from `startOptions.launch.effective` in `worker-show --full`, which is what the worker ran with. When a value is empty there, the panel uses `launch.requested`, which is what the dispatch asked for. For the agent, it first tries `startOptions.agent`.

## Live updates

MAG does not use a timer to follow a Run. It subscribes to the Orca event `agent.status.changed`, and reads once when an event comes.

- The panel reads once when it opens or when you select another Run. It also reads a Run that has ended: the coordinator can dispatch again in the same Run, and Orca does not mark this anywhere else. This read uses 1 command to check whether dispatches were added or changed. If not, the panel keeps its cache.
- After an event, the panel waits 400 milliseconds and then reads. It does not start a read while the last read has not returned. If events came in the meantime, it reads once more after that.
- While a worker is running, two reads are at least 3 seconds apart, and each read runs one `orca` command. So however many events come, the cost is not more than a poll every 3 seconds.
- While no worker is running, the panel uses events to find new Runs: it reads the Run list, with at least 15 seconds between two reads. Every agent that works in Orca sends events, so this gap is longer. When the selected Run had activity in the last 15 minutes, the panel also reads it again, because the coordinator can still dispatch tasks.
- A Run that stopped longer ago can also continue. On events, the panel checks it at most once every 60 seconds (1 command). When the last event of a burst came less than 60 seconds after the last check, the panel reads once more when the time is up. So a Run that continues shows up after about 75 seconds at most, if agent events come after that. With no events at all, you must refresh by hand or open the panel again.
- When the selected Run changed in the last 2 minutes, the gap stays at 3 seconds. For a Run with only tasks that are not dispatched, or a Run with no change for more than 2 minutes, the gap is 15 seconds, with one command per read.
- An event can come before Orca records the change. For a new dispatch, and when the worker of the event has not changed, the panel reads again after 2 seconds, at most 5 times in a row.
- The panel reads the details and steps of a settled dispatch once, and then uses the cache. For a Run that has ended, it does not read them again; it only checks the Run by the rules above.
- While an expanded worker is running, the panel reads its steps every 3 seconds (one `worker-read`). This stops when you collapse the worker or when the worker ends.
- The running times are drawn again every 5 seconds. This runs no command.
- A 300-millisecond timer moves the pulse of running nodes and the dots on the lines, 5 steps per cycle. This runs no command. The timer stops when no node is running. The panel does not use CSS animations for this; "Measurements" tells why.
- The refresh button reads everything again, for the case where the panel missed an event.
- After the panel closes, the subscription and the timers end, and there are no requests.

When an event matches a dispatch, the panel shows `blocked` and `waiting` in their colours at once. It does not wait for the next read.

The matching rule: for a chat worker, the `paneKey` of the event is `structured-agent-session-<Orca session id>:<suffix>`. This Orca session id is the same as the `assignee_orca_session_id` of the dispatch. The full `paneKey` does not match, because the suffix is different. The `sessionId` of the event does not match either: it is the agent's own session id, and the first event does not have it.

### Measurements

On 2026-12-14, one real orchestration ran on Orca 1.4.308. The coordinator and the 3 workers were all Antigravity chat sessions. A and B ran in parallel, and C depended on them.

- Chat workers send `agent.status.changed`. In the 148 seconds from the prompt to the end of all tasks, 40 events came: 20 from the coordinator and 20 from the workers. At 4 minutes 26 seconds, there were 53 in total.
- Of the 53 events, 26 came from workers, and 24 of these matched a dispatch. The 2 that did not match were the first events of B and C. They came before the panel could read the dispatches.
- Almost all events were repeated `working` events. A read that these repeated events started saw each task end, about 1 second late. The `done` event of each worker came much later (a few seconds for A and B, 2 minutes for C). So reading only when the status changes is not enough.
- Command count: over the whole Run, 25 `orca` commands per minute on average (with `worker-read` for expanded workers), about the same as a poll every 3 seconds. 9 of the 29 reads that events started found a change. Event mode saves the commands while nothing happens: 0 commands when no agent works.
- Opening the panel costs 2 commands: 1 for the Run list, and 1 to check the selected Run. When no Run is running but an agent in Orca works, the cost is at most 4 `run-list` and 1 `worker-list` per minute. These two numbers were measured with synthetic events.
- Each `orca` command uses about 0.24 seconds of CPU and a peak of about 120 MB of memory, and the process exits quickly. While A and B ran and were not expanded, these commands together used about 11% of one core. The plugin worker process itself used about 0.1%.
- A hidden panel makes no requests. After the right sidebar switched to another plugin, the renderer process of the MAG panel exited within 3 seconds. Orca reported that nothing listened to `agent.status.changed`, and the plugin ran no command in 66 seconds. When you switch back, the panel loads again and reads once. This was measured with synthetic events after the Run had ended.
- The first CSS animations drew every frame. While a node was running, the renderer process of the panel used about 11% to 13%, and the GPU process about 18% to 22%. With one step every 300 milliseconds, the same view used about 1.8% and about 2.2%. This was measured by showing ended nodes as running for a short time, not on a real Run.

### Polling mode

When the subscription fails (no `agent:read` access), the panel changes to polling by itself. You can also change it by hand:

```sh
orca plugin dev request local.mag view.set --data '{"live":"poll"}'
```

In polling mode, the panel reads the selected Run every 3 seconds while a dispatch is running. After all dispatches end, it keeps the 3-second gap for 2 more minutes, then slows to 30 seconds, and stops after 15 minutes with no change. After it stops, it still checks once a minute (1 command), and polls again when it finds a new dispatch. It reads the Run list every 30 seconds. Set `live` back to `events` to go back to event mode.

### Troubleshooting

The plugin log has every read, with its reason and whether it found a change:

```sh
orca plugin logs local.mag
```

By default, the log has only the events of the workers in the current Run, with only the status and the dispatch id on each line. Orca sends the events of all agents to the panel, also of agents that have nothing to do with the orchestration. So by default, the log does not have the full event lines (pane key, session id, workspace id). To debug events, turn on the debug switch, and turn it off when you are done:

```sh
orca plugin dev request local.mag view.set --data '{"debug":true}'
```

```sh
orca plugin dev request local.mag view.set --data '{"debug":false}'
```

## Known limits

- `worker-read` can read only the last 50 records. When earlier steps are not available, the graph has a row that says so.
- Subagents are checked only with synthetic transcripts and on a test page. None of the Runs that were available used a subagent. The format follows Orca's source.
- Orca changes the block of a subagent where the subagent started. When that place is older than the last 50 records, MAG does not see the change. A subagent that finished then shows "Result not in the recent records" once the worker has ended.
- The report of a background subagent is what Orca keeps of it, at most 512 characters. The report of a foreground subagent is at most 1,200 characters.
- Subagents that a subagent starts are not drawn.
- The messages of a subagent count toward the 50 records. A worker with busy subagents loses its early steps sooner, and shows "Result not in the recent records" more often.
- The panel keeps the steps of a finished worker. Steps that it kept before this version show no subagents. It does not read them again, because a new read gets only the last 50 records and could lose steps.
- Workers without a structured transcript (terminal workers) show only down to rounds.
- Orca deletes Runs that ended more than 24 hours ago. A deleted Run is no longer in the list.
- Orca does not record whether a Run has ended. For 2 minutes after all tasks are done, the footer says "No worker running"; only after that, it says "Ended".
- The node colours for `blocked` and `waiting` are checked only with synthetic events and tests. These two states have not appeared in a real run yet.
- It is not checked whether terminal workers send events, or whether those events match a dispatch. If they do not match, events still start reads; only the instant colour is missing.
- The project filter is checked with the workspace ids of real `worker-list` rows (local worktrees and a folder in a project group), with tests, and on a test page with synthetic data. The reads of the workspace and project lists have not run yet on a real Orca with the access granted. Remote (`ssh:`) workspaces and Windows paths are checked only with tests.
- A new Run with no worker yet is in every project. When its first worker starts in another project, the Run leaves the list at the next read of the Run, and the panel then shows the newest Run of the list.
- A finished Run that the panel cached before workspace names were added is read once in full when the panel shows it again: 1 `worker-list` and at most 1 `worker-show` for each dispatch. A Run placed before places named the project of each dispatch is placed once again: 1 `worker-list`.
- A Run is placed again only when it is the selected Run, or on the refresh button. A Run that is not selected and starts workers in another project shows up there after a refresh.
- The running times change in place, and a menu is not built again when its content does not change. When the content of the graph really changes (a new round, a new step, a status change), the panel still builds the whole graph again once, and the keyboard focus is lost at that moment.

## Development

```sh
orca plugin validate .
orca plugin test .
orca plugin dev load .
```

The first `dev load` returns `approval_required`, with the access and a fingerprint. After you check the access, run it again with `--approve <fingerprint>`.

The pictures of this README are in `docs/images/`. They show made-up data. Orca installs a plugin from GitHub with every file of its repository except `.git`, so the pictures (about 0.85 MB) are in an installed copy too. The plugin does not load them.

### Type check

The Orca type definitions are not in the repository. First write them to `.orca/types` (`dev load` also writes them):

```sh
orca plugin types .
```

The plugin has no `node_modules` of its own. The type check uses a `node_modules` that has `typescript` and `@types/node`, for example an Orca source checkout with its dependencies installed. The worker uses `process` and `node:child_process`, so it needs the Node types. Set `ORCA_SRC` to the path of that checkout:

```sh
ORCA_SRC=/path/to/orca
"$ORCA_SRC/node_modules/.bin/tsc" -p tsconfig.json --noEmit --skipLibCheck \
  --typeRoots ".orca/types,$ORCA_SRC/node_modules/@types" \
  --types "orca,orca-host,orca-frame,orca-worker,orca-services,orca-testing,node"
```

No output and exit code 0 means that the check passed. Only `tsc -p tsconfig.json --noEmit` reports that `process` is not found, because `.orca/types` has no Node types.

To check only the data reads, use `orca plugin dev request`. It does not change the Orca interface:

```sh
orca plugin dev request local.mag diag
```

```sh
orca plugin dev request local.mag run.rows --data '{"runId":"<run_id>"}'
```

`run.rows` gives the rows in time order, oldest first, in every panel direction. By default it gives Chinese text, because the worker cannot read the interface language of Orca. Add `"lang":"en"` for English.

`orca plugin shot` and `orca plugin open` switch the right sidebar to this panel.

## License

MIT, see [LICENSE](LICENSE). The agent logos are not covered by it: they come from Orca under its own MIT License, and they stay trademarks of their owners (see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
