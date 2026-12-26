# Chat with your data: an MCP app

**Ask an AI assistant about a database in plain English and get an interactive chart inside the chat.** This is a [Model Context Protocol](https://modelcontextprotocol.io) (MCP) server with an [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview) view. The assistant writes the SQL, the server runs it read-only, and the chart appears in the conversation.

[![Live demo](https://img.shields.io/badge/demo-live-brightgreen)](https://chat-with-your-data-mcp.vercel.app)
[![CI](https://github.com/rahul21chavan/chat-with-your-data-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/rahul21chavan/chat-with-your-data-mcp/actions/workflows/ci.yml)
![MCP 2026-07-28](https://img.shields.io/badge/MCP-2026--07--28-257de0)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![License: MIT](https://img.shields.io/badge/license-MIT-green)

**Live demo: [chat-with-your-data-mcp.vercel.app](https://chat-with-your-data-mcp.vercel.app)**. To use it in an assistant, connect `https://chat-with-your-data-mcp.vercel.app/mcp`.

![The question "Compare revenue and profit for each category" answered with a bar chart](docs/chart.png)

It costs nothing to run. The user's own assistant does the thinking, so the server needs no AI key, and it fits on a free hosting plan.

## What it can do

- **Charts in the chat.** Bars, lines, headline numbers and tables, with light and dark themes. Every chart also has its table and the SQL behind it.
- **Ask about a point.** Select a bar and the assistant is told which one, so "why is this so high?" works.
- **Shared definitions.** The server tells the assistant what "revenue" or "a sale" means, so the same question gets the same figure.
- **Your own files.** Run it on your computer with CSV files or a SQLite database.
- **Works without charts too.** Assistants that cannot show MCP Apps get the same answer as text.

## Run it yourself

You need Node.js 22 or 24.

```bash
git clone https://github.com/rahul21chavan/chat-with-your-data-mcp.git
cd chat-with-your-data-mcp
npm install
npm start
```

Open http://localhost:3000. The page is a small MCP host: it calls the real server and shows the real chart view. There is no AI on the page, so its questions come with their SQL ready.

## Connect an assistant

**Claude, with the hosted demo.** In Claude, open [Connectors](https://claude.ai/customize/connectors), choose Add, then Add custom connector. Paste `https://chat-with-your-data-mcp.vercel.app/mcp` and choose No sign-in. The free plan [allows one custom connector](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).

**Claude Desktop, on your computer.** Open Settings, Developer, Edit Config, and add this with your own path. Then restart the app.

```json
{
  "mcpServers": {
    "chat-with-your-data": {
      "command": "node",
      "args": ["/path/to/chat-with-your-data-mcp/build/stdio.mjs"]
    }
  }
}
```

**Claude Code.** Answers are text here, because a terminal cannot show charts.

```bash
claude mcp add chat-with-your-data -- node /path/to/chat-with-your-data-mcp/build/stdio.mjs
```

The MCP Apps project [lists the other assistants](https://github.com/modelcontextprotocol/ext-apps#supported-clients) that can show these charts, including ChatGPT and VS Code.

Then ask something like:

- Which products sold the most last month?
- Compare revenue and profit for each category.
- Are people moving from web to mobile?

### Use your own data

Add your files after `stdio.mjs`. Each CSV file becomes a table. A SQLite database is used as it is.

```bash
node build/stdio.mjs sales.csv targets.csv
node build/stdio.mjs shop.sqlite
```

The files are read into memory and never changed. The table layout, some sample values and the rows a query returns are sent to your assistant, so do not use data that you may not share with it.

## How it works

```mermaid
flowchart LR
  U[You] -->|question| A[AI assistant]
  A -->|describe_data| S[MCP server]
  A -->|show_chart: SQL| S
  S --> C{Read-only<br/>check}
  C -->|refused, with a reason| A
  C -->|allowed| W[(SQLite in a<br/>worker thread)]
  W --> M[Chart builder]
  M -->|rows as text| A
  M -->|chart data| V[Chart view<br/>in the chat]
  V -->|selected point| A
```

| Tool | What it does |
|---|---|
| `describe_data` | Returns the tables, allowed values, date ranges and business definitions |
| `run_query` | Runs one query and returns the rows as text, for lookups and checks |
| `show_chart` | Runs one query and shows it as a chart, a number or a table |

The server keeps no state between requests, which suits serverless hosting. The same endpoint serves the stateless 2026-07-28 protocol and older clients that still start with `initialize`. The tests use a client of each kind.

### Safety

An AI model writes the SQL, so the server does not trust it:

1. **A check on the statement.** Only one `SELECT` or `WITH` query is allowed. The assistant gets the reason when a query is refused.
2. **A read-only database.** SQLite's `query_only` mode is on, and the database is a copy in memory.
3. **Limits.** A query runs in its own thread and is stopped after 5 seconds (30 for your own files). Memory, rows and result size are capped too.
4. **A closed view.** The chart loads nothing from the network, and data is only ever added to it as text.

The hosted endpoint has no login or rate limit. That is fine for made-up sample data. Add both before you put real data behind it.

## Deploy for free

1. Fork or push this repository to your GitHub account.
2. Import it at [vercel.com/new](https://vercel.com/new) and keep the default settings. It needs no environment variables.
3. Open the site and copy the address it shows.

## Development

```bash
npm run dev        # build, then serve on http://localhost:3000
npm run typecheck
npm test           # run after a build: it tests the built server
npm run test:e2e   # browser tests of the page and the chart view
```

| Folder | Contents |
|---|---|
| `src/lib` | SQL check, chart builder and CSV reader, with no dependencies |
| `src/worker` | SQLite in a worker thread |
| `src/server` | MCP tools, and the HTTP, local and command-line entry points |
| `src/view` | The chart view, drawn as plain SVG |
| `src/site` | The landing page |

The sample shop, Trailhead Outfitters, is fictional. `npm run dataset` generates its data from a fixed seed. The shop and the idea of the SQL check come from my [Agentic Text2SQL](https://github.com/rahul21chavan/agentic-text2sql) project.

## License

[MIT](LICENSE)
