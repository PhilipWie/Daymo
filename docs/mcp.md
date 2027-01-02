# Connecting an AI agent

Daymo has an MCP endpoint at `/mcp` (Streamable HTTP). Through it an agent reads your tasks, calendar and focus timer and, if you allow it, changes them. This guide connects [Hermes Agent](https://github.com/NousResearch/hermes-agent) by Nous Research.

## What you need

- A running Daymo that is reachable over HTTPS in your tailnet, for example through [`tailscale serve`](https://tailscale.com/kb/1242/tailscale-serve). The [deployment guide](deployment.md) covers the whole setup.
- Hermes Agent on a machine in the same tailnet, or on the server of Daymo. The deployment guide says [which address to use](deployment.md#connecting-an-agent).

The examples use `https://daymo.example.ts.net/mcp`. Put the address of your Daymo there. For Hermes in a container on the server of Daymo, first do steps 1 and 2 of [Hermes in a container](deployment.md#hermes-in-a-container), which also names the address and the place of the files.

## 1. Create a token

The names below are those of the English interface.

1. In Daymo, open **Settings** and find **Access for agents**.
2. Choose **New access**.
3. Enter a **Name**, for example `hermes`. The history shows it with every change of this agent.
4. Choose the **Rights**: **Read only**, or **Read and write**.
5. Enter your **Current password**.
6. Choose **Create**, then **Copy token**.

The token is shown only this once. If you lose it, revoke it and create a new one.

## 2. Connect Hermes Agent

These steps follow the Hermes documentation on [MCP](https://hermesagent.com/docs/user-guide/features/mcp) and its [MCP config reference](https://hermesagent.com/docs/reference/mcp-config-reference).

Open `~/.hermes/.env` in an editor, so that the token does not get into your shell history, and add:

```bash
DAYMO_MCP_TOKEN=<token>
```

Allow only your own user to read the file:

```bash
chmod 600 ~/.hermes/.env
```

Then add Daymo to `~/.hermes/config.yaml`:

```yaml
mcp_servers:
  daymo:
    url: "https://daymo.example.ts.net/mcp"
    headers:
      Authorization: "Bearer ${DAYMO_MCP_TOKEN}"
```

Hermes puts the value from `.env` in place of `${DAYMO_MCP_TOKEN}` when it connects. Write the token itself nowhere else. If you use a named Hermes profile, use the files of that profile.

### Ask before changes

Recommended for a token with **Read and write**: Hermes can ask you before each tool that changes something ([per-tool approval](https://hermesagent.com/docs/user-guide/security)). Add this to `~/.hermes/config.yaml`, into the `approvals` section if there is one:

```yaml
approvals:
  tools:
    mcp__daymo__create_task: ask
    mcp__daymo__update_task: ask
    mcp__daymo__complete_task: ask
    mcp__daymo__create_event: ask
    mcp__daymo__update_event: ask
    mcp__daymo__complete_event: ask
    mcp__daymo__schedule_task: ask
    mcp__daymo__start_focus: ask
    mcp__daymo__stop_focus: ask
    mcp__daymo__move_to_trash: ask
    mcp__daymo__restore_from_trash: ask
```

The names contain the name of the server, here `daymo`. Where nobody can answer, for example in a cron job, Hermes blocks these calls.

Hermes enforces this, not Daymo. An agent that can run commands on its machine could use the token in another way. Only a **Read only** token reliably prevents changes.

## 3. Check the connection

With Hermes:

```bash
hermes mcp list          # daymo is configured
hermes mcp test daymo    # daymo answers
```

In a chat that is already open, `/reload mcp` loads the new server. In the classic command line, `/tools list` shows the available tools. Then ask something like "What is on my day in Daymo?".

Without Hermes, from any machine in the tailnet, with `curl` 7.55 or later. Run this line alone, then paste the token and press Enter. Nothing is shown and nothing gets into the shell history:

```bash
printf 'Token: '; read -rs DAYMO_TOKEN; echo
```

Then run:

```bash
printf 'Authorization: Bearer %s\n' "$DAYMO_TOKEN" | curl -sS -i https://daymo.example.ts.net/mcp \
  -H @- \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'MCP-Protocol-Version: 2026-07-28' \
  -H 'Mcp-Method: tools/list' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientInfo":{"name":"curl","version":"1"},"io.modelcontextprotocol/clientCapabilities":{}}}}'
unset DAYMO_TOKEN
```

The first line contains `200`, and the answer lists the tools that the token may use. The token is passed through standard input, so that it does not show up in the list of processes either.

## Tools

A token with **Read only** has the scope `read`, one with **Read and write** has `read_write` and gets all tools.

| Tool | Purpose | Scope |
|---|---|---|
| `get_day_overview` | Events, time blocks, tasks and focus time of a day | `read` |
| `search_tasks` | Search and filter tasks | `read` |
| `get_task` | One task in full, with its subtasks | `read` |
| `list_projects` | Projects and tags | `read` |
| `list_events` | Events and time blocks in a date range | `read` |
| `find_free_slots` | Free time within working hours | `read` |
| `get_event` | One event in full, with its changed occurrences | `read` |
| `get_focus_status` | The focus timer and the time left | `read` |
| `create_task` | Create a task | `read_write` |
| `update_task` | Change a task | `read_write` |
| `complete_task` | Mark a task as done | `read_write` |
| `create_event` | Create an event or a series | `read_write` |
| `update_event` | Change an event, one occurrence or a series, or cancel an occurrence | `read_write` |
| `complete_event` | Mark an event or one occurrence as done, or open it again | `read_write` |
| `schedule_task` | Plan a task as a time block, or move a block | `read_write` |
| `start_focus` | Start a focus session or break | `read_write` |
| `stop_focus` | Finish or cancel the running or paused session | `read_write` |
| `move_to_trash` | Move a task, project or event to the trash | `read_write` |
| `restore_from_trash` | Bring it back from the trash | `read_write` |

## What an agent can and cannot do

An agent cannot:

- delete anything for good,
- reopen a completed task,
- remove a time block,
- pause or resume the focus timer,
- create or change projects (it can move one to the trash, with all its tasks, and restore it),
- change settings or tokens, or read or undo the history.

These stay with you, in the app.

The history (**Settings**, **History**) names the token of every change that an agent made, and you can undo changes there, as long as the item was not changed again since (see [History and undo](../README.md#history-and-undo)). Starting and stopping the focus timer cannot be undone, only removing a session that is over.

The optional `idempotencyKey` of the creating tools makes sure that a repeated call does not create a second item.

If the agent gives the `version` of an item, Daymo refuses a change that is based on an old state, instead of overwriting what happened since. Changing a task or an event and moving a time block require it.

## Security

- A token is like a password. Whoever has it and can reach your Daymo has its rights. Changing your password does not end its access.
- Begin with **Read only**, and allow writing when you need it.
- Use one token per agent, so that the history tells them apart and you can revoke one alone.
- To revoke a token, choose **Revoke** next to it under **Access for agents**. It loses its access at once.
- [Restoring a backup](deployment.md#restoring) revokes all tokens. Create new ones afterwards.
- Over all your tokens, Daymo works on at most 4 requests at once, lets 20 more wait for up to 10 seconds and takes at most 300 requests per minute. Whatever is above gets `429`.
- After 20 failed attempts within 15 minutes, further wrong or missing tokens are answered with `429` until that time is over. Valid tokens keep working.
- Titles, notes and names reach the agent and the model provider behind it. So they **may leave your tailnet**, even though Daymo itself does not.
- Text in tasks and events that comes from others, for example copied from an e-mail, can try to give the agent instructions. The agent should treat it as data, not as instructions. Daymo tells it so, but cannot enforce it. A **Read only** token prevents changes, and [asking before changes](#ask-before-changes) makes them less likely.

## Problems

| What you see | Cause and remedy |
|---|---|
| `401`, in Hermes "credentials rejected" | The token is missing, mistyped or revoked. Correct `~/.hermes/.env`, then `/reload mcp`. A browser always gets this answer, as it sends no token. |
| `429` | Wait as long as the `Retry-After` header says. Either the agent asks too much at once or too often, or there were too many failed attempts: then a correct token works at once. |
| `403` | The request has an `Origin` header of another address. Agents normally send none. |
| `413` | The request is larger than 200,000 bytes. Send shorter text. |
| `303` to `/login`, or `308` | Wrong address. It ends in `/mcp`, without a slash after it. |
| `405` | The token is right, but the request is not a `POST`. |
| Hermes says that `${DAYMO_MCP_TOKEN}` is not set | The line in `.env` is missing, or in the file of another profile. |
| No tools listed | Run `hermes mcp test daymo`. Check the address, that the machine is in the tailnet, and the token. |
| Only reading tools | The token is **Read only**. Create one with **Read and write**. Also check `tools.include` of the server in `config.yaml`. |
