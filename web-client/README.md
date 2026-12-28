# Praxis web client

Mission control dashboard: workspaces (schematics and grids), channels, runs and devices. Vite builds it into static files, so there is no server that renders pages.

```bash
npm ci
npm run dev     # http://localhost:3000, needs the API (PRAXIS_API_URL, default http://127.0.0.1:8000)
npm test        # logic
npm run lint
npm run build   # also checks the types
```

## Where things are

| Folder        | What is in it                                                                      | May import from           |
| ------------- | ---------------------------------------------------------------------------------- | ------------------------- |
| `app/`        | Addresses and pages. Only puts features together.                                  | everything                |
| `features/`   | One folder for each part of the product, with its data, its logic and its screens. | features, components, lib |
| `components/` | Building blocks that know nothing about Praxis: buttons, dialogs, the tree.        | lib                       |
| `lib/`        | Small functions without any screen: storage, colors, addresses, checking values.   | nothing                   |

| Feature     | What it does                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `nodes`     | Everything stored in a tree: workspaces, channels, devices and folders. Also the Archive page of the settings.                 |
| `channels`  | Live values from the API (`telemetry.ts`, `live.ts`), recorded values (`history.ts`), sending commands, and dragging channels. |
| `events`    | The bar at the bottom, with the events and alerts of each system.                                                              |
| `schematic` | The schematic workspace, see below.                                                                                            |
| `grid`      | The grid workspace, which is divided into tiles with charts. It uses the editor of the schematic.                              |
| `auth`      | The login page, the account menu, the list of the settings, and the page where `admin` manages users and API keys.             |
| `storage`   | The Data page of the settings: how much space each device takes, and deleting what it recorded.                                |
| `shell`     | Header with the connection status, and sidebar.                                                                                |
| `runs`      | The Runs panel. It is empty, because the API does not record runs.                                                             |

## How data flows

- **Reading:** `nodes/nodes.ts` loads the trees. Any component reads them with `nodesOf("Channels")`.
- **Changing:** a component calls a function in `nodes/actions.ts` or `schematic/save.ts`. It calls the API, and refreshes the trees. The API checks the input.
- **From the browser to the API:** everything goes to `/api/v1` at the address of the page. `proxy` in `vite.config.ts` passes it on during development, and the `Caddyfile` in production.
- **Login:** the API sets a cookie that scripts cannot read. `nodes/api.ts` shows the login when the API answers 401.
- **Addresses:** `app/dashboard.tsx` chooses the page of an address. `lib/router.ts` follows links without loading the page again.
- **Live values:** `telemetry.subscribe(channel, listener)` says when there is a new value, `telemetry.latest(channel)` returns it. All of them come over one WebSocket (`channels/live.ts`), which only asks for the channels that are subscribed to. `latest` keeps the last value, and `telemetry.isStale(channel, staleMs)` says whether it is older than that. `subscribe` takes the same time as its third argument and also calls the listener at that moment. Widgets use `isStale` of `widgets/source.ts`, which takes the time from their properties. `telemetry.peaks(channel)` returns the lowest and highest value since the previous message, for signals that are faster than the screen.
- **Units:** a unit belongs to the channel. `channels/units.ts` hands it to the canvas, which draws without components.
- **Failing:** functions that can fail return a `Result`: `{ ok: true, value }` or `{ ok: false, error }`. Show the error, never ignore it: in a dialog with the `message` of `DialogFooter`, which has a fixed place so that nothing moves, or with `showToast`. Both show a `Message` (`components/ui/message.tsx`), with a "Details" button when it does not fit. Try every toast and error at `/dashboard/toasts`, in development only. Add new ones there too (`app/toast-gallery.tsx`).

Data from outside (the API, browser storage, a drop, a file) is `unknown` until a function in the code has checked it.

## Solid in short

A component is a function that runs once. After that, only the expressions that read a changed value run again.

- Read a prop as `props.name` where it is used. Taking it apart (`{ name }`) reads it once and it never changes again. `npm run lint` reports this.
- `untrack(() => props.name)` says that a prop is read once on purpose.
- Use `<Show>` and `<For>` for conditions and lists, not `if` and `map`. They keep the elements that did not change.
- Something that is not made with Solid, such as telemetry or the editor, becomes reactive with `follow` in `lib/follow.ts`.

## The schematic

| Folder     | Job                                                                                     |
| ---------- | --------------------------------------------------------------------------------------- |
| `model/`   | What a schematic is, and how it is loaded and saved.                                    |
| `widgets/` | One file for each kind of widget.                                                       |
| `symbols/` | The symbol library, and reading SVG.                                                    |
| `routing/` | Finds the path of a connection.                                                         |
| `editing/` | `SchematicEditor`: the document, the selection, undo and saving. No screen, no browser. |
| `canvas/`  | Draws the editor's state, and turns the mouse and keyboard into calls to the editor.    |
| `panels/`  | The panel on the right: assets and properties.                                          |

Every change goes the same way. `canvas/` or `panels/` calls a method of `SchematicEditor`. The editor creates a new state, and that state is drawn and saved.
While something is dragged the editor only shows a preview. The document changes once, on the drop.

## How to add something

Follow the steps in order. If you forget one, TypeScript almost always reports it.

- **A kind of widget:** write its definition in `schematic/widgets/`, add it to `registry.ts`, and give it a picture in `panels/asset-preview.tsx`. Loading, saving, undo and resizing follow from the definition. A property that no other widget has also needs a row in `panels/properties-panel.tsx`.
- **A type of node:** add it to `NodeType` and `Tree::allows` in `api/src/rules.rs`, run `cargo test write_rules -- --ignored` in `api`, which writes `lib/rules.ts`, and add it to `NODE_TYPES` in `nodes/node-trees.ts`.
- **A type of workspace:** a type of node, and its page in `VIEWS` in `app/workspace.tsx`.
- **A sidebar tab:** its address in `lib/routes.ts`, its button in `shell/sidebar.tsx` (TypeScript does not report this one), and its panel in `app/dashboard.tsx`.
- **A page of the settings:** add it to `SETTINGS_PAGES` in `auth/settings-panel.tsx`. The list, the search and the address follow from it.
- **A page for channels:** add it to `pageAt` in `app/dashboard.tsx`, and set `hasPages` for `Channels` in `nodes/node-trees.ts` so that a click opens it.

## What is on screen

- **`--`** means that there is no value. None arrived, or the device reported an invalid reading.
- **A red ring** means that the value is stale. No new one arrived for 5 seconds, or for the time in "Stale after" in the properties of the widget. The last value stays visible, and the line of a chart is interrupted. Choose a longer time for a channel that is slow on purpose.
- **Send command** is in the context menu of a command in the Channels tree. The dialog shows the channel `x_state` next to the command `x_cmd` if there is one.

## Tests

Tests sit next to the code as `*.test.mjs` and run in Node without a browser or a build. For that, files without a screen import each other
with a relative path and the extension (`"../model/geometry.ts"`). Files with a screen can use `@/`.
