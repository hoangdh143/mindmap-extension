# MindMap for Claude

Mind maps you and Claude build together. MindMap runs a mind-map app on your
computer and gives Claude tools to work on the same maps.

Everything stays on your machine: maps are `.mindmap.zip` files in a folder you
choose, the app is served from `127.0.0.1`, and it makes no requests to any
other host. There is no account, cloud storage, or built-in AI provider. Claude
is the AI, working on your maps through MindMap's tools.

## Install

It works on Windows, macOS and Linux. Pick **one** of these, not both:

| You use                          | Install                                           | You need                                           |
| -------------------------------- | ------------------------------------------------- | -------------------------------------------------- |
| Claude Desktop, in regular chats | [The extension](#claude-desktop) (`mindmap.mcpb`) | Nothing else                                       |
| Claude Code                      | [The plugin](#claude-code), with `/` commands     | [Node.js](https://nodejs.org) 18 or later, and Git |

MindMap runs on your computer, so it doesn't work on claude.ai in a browser or in
the mobile apps.

### Claude Desktop

1. Download
   [**mindmap.mcpb**](https://github.com/hoangdh143/mindmap-extension/releases/latest/download/mindmap.mcpb).
2. In Claude Desktop, open **Settings** → **Extensions**, drag the file into that
   window, and click **Install**. Double-clicking the file also works on Windows
   and macOS. On Linux, use **Install Extension…** there and choose the file.
3. Choose your **Mind maps folder** (default `~/Documents/MindMaps`), and make sure
   MindMap is turned on.
4. Start a new chat and ask Claude to "open my mind maps".

Don't use `mindmap-plugin.zip` for this: Claude Desktop doesn't run its tools in
regular chats.

On Linux, Claude Desktop is in beta, for Ubuntu 22.04 or later and Debian 12 or
later.

To update, download the latest file and install it again.

### Claude Code

Run these in a terminal, one at a time:

```bash
claude plugin marketplace add hoangdh143/mindmap-extension
```

```bash
claude plugin install mindmap@mindmap
```

Then restart Claude Code. Inside Claude Code, the same commands start with
`/plugin` instead of `claude plugin`.

To update, run `claude plugin marketplace update mindmap`, then
`claude plugin update mindmap@mindmap`. To remove it, run
`claude plugin uninstall mindmap@mindmap`.

### Try it

Ask Claude:

> Make a mind map about photosynthesis, then open it.

The map opens in your browser. The plugin also adds commands:

| Command              | What it does                                     |
| -------------------- | ------------------------------------------------ |
| `/mindmap:map-topic` | Builds a new map about a topic                   |
| `/mindmap:quiz-me`   | Quizzes you on the cards due for review          |
| `/mindmap:open-app`  | Opens the app, at the list of maps or at one map |
| `/mindmap:export`    | Exports a map as an interactive web page         |
| `/mindmap:app-on`    | Turns the app on                                 |
| `/mindmap:app-off`   | Turns the app off                                |
| `/mindmap:settings`  | Shows or changes the settings                    |

### Settings

In Claude Desktop, change them under **Settings** → **Extensions** → **MindMap**.

The plugin starts with `~/Documents/MindMaps`, port 47123 and the app on. To
change them, ask Claude ("use D:\Maps as my mind maps folder") or run
`/mindmap:settings`. The **mindmap_settings** tool saves them in MindMap's own
settings file (`%APPDATA%\MindMap\settings.json` on Windows,
`~/Library/Application Support/MindMap/settings.json` on macOS,
`~/.config/mindmap/settings.json` on Linux), and a new folder or port applies at
once. The plugin has no Claude plugin settings, because Claude Desktop does not
start a plugin server whose plugin settings have never been saved.

## Using it

Ask Claude to "open my mind maps", or call **open_mindmap_app**. The app opens
in your browser at `http://127.0.0.1:47123`. It lists every map in the folder,
and **New map** creates a file there.

The app is on whenever Claude runs MindMap. Ask Claude to "turn the
mindmap app off" (or "on") to stop or start it, or "is the mindmap app on?" to
check. Opening the app turns it on if it is off. To keep it off until you ask
for it, turn off **Start the app automatically** in the settings.

- Edits in the app are saved to the folder within a second.
- Claude's edits show up in an open map within a few seconds.
- If both of you change the same map at once, the app keeps both sets of
  changes.
- Deleting a map from the app moves its file to the folder's hidden `.trash`
  folder.

In the app:

- **Three views** of the same map: columns, an outline you can type into
  (Enter for a new card, Tab / Shift+Tab to indent), and a graph where you can
  rename and add cards. Switch with the toolbar, **O** (outline) or **G** (graph).
- **Notes** are Markdown with math, images (paste, drop or use the **Image**
  button) and embedded videos: a YouTube, Vimeo or `.mp4` link on its own line
  becomes a player. Nothing is loaded from the video site until you press play.
- **Claude's edits** are highlighted on the cards they touched, with a toast to
  undo them or jump to them. **Undo / redo** (⌘Z / ⇧⌘Z, or Ctrl+Z / Ctrl+Y)
  covers your edits and Claude's.
- **Ask Claude** on a card copies a ready-made request (expand, explain, add
  examples, quiz me, reorganize) to paste into Claude Desktop.
- **Search** shows results as you type, from this map and from your other maps.
  **⌘K / Ctrl+K** opens a command palette for actions, cards and maps.
- **Review**: add cards to spaced-repetition review; the **Daily review** page
  lists what is due across all maps and keeps your streak.
- **Export** a map as Markdown, an interactive web page (HTML), a PNG image, or
  print it / save it as PDF.
- **New map** offers templates: study topic, project plan, reading notes and
  meeting notes.

App settings (theme, font, language) are stored by your browser for this
address. Keep the **App port** setting unchanged, or the app starts with fresh
settings.

## Sharing a map as a web page

A map can be exported as one `.html` file that opens in any browser, offline and
without MindMap. The reader can pan, zoom, fold branches, search, and read every
note with its math, images and attached files.

- **In the app:** **More → Export as interactive page (HTML)**, or the same
  action in the command palette. The browser downloads the file.
- **From Claude:** ask to "export my Biology map as a web page"
  (**export_mindmap**). It can export one branch, and saves the file in the maps
  folder, next to the map. It only replaces an earlier export when told to.

The file is a copy: later edits to the map don't change it. It holds the cards'
titles, notes, tags and attachments; review history and Feynman explanations are
left out. Images that a note links from the web still need a connection, and
YouTube and Vimeo videos open on their own site when the file is opened from
disk. The viewer adds about 1.2 MB to each file.

## Tools

| Tool                 | What it does                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------- |
| `open_mindmap_app`   | Opens the app at the list of maps, or at one map and card; turns the app on if off                      |
| `start_mindmap_app`  | Turns the app on                                                                                        |
| `stop_mindmap_app`   | Turns the app off (maps and tools keep working)                                                         |
| `mindmap_app_status` | Says whether the app is on, and its address                                                             |
| `mindmap_settings`   | Shows or changes the maps folder, app port and auto-start; the extension's own settings take precedence |
| `list_mindmaps`      | Lists the maps in the folder                                                                            |
| `read_mindmap`       | Shows a map or branch as an outline with card ids                                                       |
| `get_node`           | Shows one card in full (note, tags, Feynman explanation, attachments, review state)                     |
| `search_mindmaps`    | Searches titles, notes and tags (`#tag` matches tags only)                                              |
| `create_mindmap`     | Creates a map from nested cards or a Markdown outline                                                   |
| `export_mindmap`     | Saves a map or branch as one interactive HTML file that opens in any browser                            |
| `add_nodes`          | Adds cards under a parent                                                                               |
| `update_node`        | Changes title, note (replace or append), tags or Feynman explanation                                    |
| `delete_node`        | Deletes a card and everything below it                                                                  |
| `move_node`          | Moves a card to another parent or position                                                              |
| `list_due_reviews`   | Lists cards due for spaced-repetition review                                                            |
| `record_review`      | Records a 0–5 recall grade on the app's SM-2 schedule                                                   |

Two prompts come with it: **quiz_me** (review the due cards) and **map_topic**
(build a new map about a topic).

## Layout

```
src/              the MindMap web app (React + Vite), built into extension/app
src/viewer/       the page that HTML exports are made from, built into one file,
                  extension/app/export-viewer.html (vite.viewer.config.ts)
server/src/       the MCP server + local web server, bundled into extension/server
server/test/      end-to-end tests for the server
extension/        the bundle that gets packed: manifest.json, icon, built app and server
```

One Node process, started by Claude Desktop, does both jobs:

- **MCP server (stdio):** the tools above, working on files in the folder.
- **Web server on 127.0.0.1:** serves `extension/app` plus a small folder API
  under `/api/local`.

The API only answers on the loopback address, checks the Host header, and needs
a custom request header, so other websites can't read or change your maps.
Edits from Claude and from the app go through the same per-file lock, and each
save goes through a temp file and a rename.

## Development

Built from the app in `mindmap-web`, minus Supabase (auth, admin, cloud files),
Vercel, and the in-app AI features (Explain, Expand, Chat, Feynman, Agent,
WebLLM). Fonts are bundled instead of loaded from Google Fonts.

### Build and install from source

```bash
git clone https://github.com/hoangdh143/mindmap-extension.git
cd mindmap-extension
npm install
npx playwright install chromium   # once, for the browser tests in npm run pack
npm run pack          # runs every check, then writes mindmap.mcpb
npm run pack:plugin   # writes dist/plugin (a marketplace) and dist/mindmap-plugin.zip
```

Install `mindmap.mcpb` as above, or add your own plugin build with
`/plugin marketplace add ./dist/plugin` and `/plugin install mindmap@mindmap-local`.

### Release a version

1. Set the same new version in `package.json`, `extension/manifest.json`,
   `plugin/.claude-plugin/plugin.json` and `server/src/index.ts` (`VERSION`), and
   commit it.
2. Tag that commit and push both: `git tag v1.2.3`, then
   `git push origin master v1.2.3`.

`.github/workflows/release.yml` then runs every check, puts the built plugin on
the `plugin` branch, which `.claude-plugin/marketplace.json` points to, and
creates the GitHub release with `mindmap.mcpb` and `mindmap-plugin.zip`. Don't
edit that branch by hand: each release replaces it.

### Scripts

```bash
npm run dev         # Vite dev server; proxies /api/local to a running
                    # extension server on MINDMAP_PORT (default 47123)
npm test            # unit and integration tests (Vitest)
npm run coverage    # the same, with coverage; fails below the thresholds
npm run e2e         # builds, then runs the browser tests (Playwright)
npm run check       # every quality gate below except the browser tests
npm run build       # app + server into extension/
npm run pack        # check + build + browser tests, then mindmap.mcpb
```

### Quality gates

`npm run check` runs, in order, and stops at the first failure:

| Step           | Tool        | Fails when                                                                            |
| -------------- | ----------- | ------------------------------------------------------------------------------------- |
| `typecheck`    | TypeScript  | any type error, in app, server, tests or configs                                      |
| `lint`         | ESLint      | any error **or warning**                                                              |
| `format:check` | Prettier    | a file isn't formatted (`npm run format` fixes it)                                    |
| `knip`         | knip        | an unused file, export or dependency, or an import of a package not in `package.json` |
| `audit`        | npm audit   | a high or critical vulnerability in a runtime dependency                              |
| `coverage`     | Vitest + V8 | a test fails, or coverage drops below the thresholds in `vitest.config.ts`            |
| `test:bundle`  | node:test   | the built server bundle misbehaves end to end                                         |

The browser tests (`npm run e2e`) start the built extension on a temporary
maps folder and drive the app in Chromium (desktop and phone sizes). Every
browser test also fails if the app logs an error or contacts any host other
than the local server.

**Where things are enforced:**

- **On commit** (git hook, installed by `npm install`): staged files are
  formatted, linted with zero warnings, their related unit tests run, and the
  whole project is type-checked.
- **On `npm run pack`:** the full check, the build and the browser tests.
- **In CI** (`.github/workflows/ci.yml`): the full check with a coverage
  summary, the browser tests, then packaging; coverage and failure reports are
  kept as build artifacts. The unit, bundle and browser tests also run on macOS
  and Windows (`platforms.yml`), and a release is published only if they pass.

**Coverage** is measured on the logic: `src/lib`, `src/models` and the server
(`server/src`, except its process entry point). Screens are covered by the
browser tests instead. Tests sit next to the code they test (`*.test.ts`);
browser tests are in `e2e/`.

### Type safety and linting

- **TypeScript** runs in `strict` mode plus `noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`,
  `noImplicitReturns` and `noImplicitOverride`, for both the app
  (`tsconfig.app.json`) and the server (`server/tsconfig.json`).
- **ESLint** uses typescript-eslint's `strictTypeChecked` and
  `stylisticTypeChecked` configs with type information, plus the React Hooks
  (React Compiler) and fast-refresh rules. `npm run lint` fails on any warning.
- **Data from outside the type system is validated, not cast.** Map files, the
  folder API and browser storage go through `src/models/normalize.ts`; settings
  through `loadSettings`; the server's maps through `normalizeNode` in
  `server/src/tree.ts`. The Vietnamese strings are typed against the English
  ones, so a missing translation is a compile error.

`src/lib/htmlExport.ts` fills a map into the export page. The app and the server
both use it, so it must import nothing from either.

`server/src/tree.ts` mirrors the app's `Node` model (`src/models/Node.ts`) and
SM-2 `reviewNode`. If those change, update both.

## License

[MIT](LICENSE)
