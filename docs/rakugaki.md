# The command rakugaki

`rakugaki` asks someone for a sketch: it prints a URL, waits until the drawing is done on that page (in a browser on this computer, or on a phone on the same Wi-Fi), saves it as a PNG (and an SVG if asked) in the current folder and prints where. The skill of the Claude Code plugin [rakugaki](../README.md) runs it.

```sh
rakugaki --open --title "Sketch the dashboard layout"
```

[日本語](rakugaki.ja.md)

## Install

The command comes with the plugin: the plugin carries it built, in its `bin/`, and Claude Code puts that folder on the `PATH` of Claude's Bash tool while the plugin is on. There is nothing else to install; it needs Node.js 22 or later. To install the plugin, see [Install](../README.md#install).

To run it from your own terminal too, or from another agent, install the npm package [`rakugaki`](https://www.npmjs.com/package/rakugaki): `npm install -g rakugaki`. Or run it once without installing it: `npx rakugaki`. It is the same command as the one in the plugin.

- **Updates.** The plugin is the npm package `rakugaki`, at the version that the marketplace names ([CHANGELOG](../CHANGELOG.md)). When the marketplace names a new version, Claude Code updates the plugin (with `autoUpdate`), and the command with it, as it is a part of the plugin. A command you installed yourself is updated with `npm install -g rakugaki@latest`.
- **Keep the marketplace source.** Once you have set the `source` of `extraKnownMarketplaces.rakugaki`, do not change it: a marketplace whose source no longer matches the one installed is "added but ignored". To move it, give it a new name.
- **Settings from a dotfiles repository.** Add the same keys there. The settings name only the marketplace and the plugin, so they hold nothing secret.
- **The page's language.** The drawing page is in English, and in Japanese when the browser's language is Japanese.

## Draw on your phone

The command prints one `url=`. Open that URL on your phone (tap it, or paste it), draw with your finger, press **Done**. The phone and the computer must be on the same Wi-Fi. The same URL also works in a browser on the computer, so there is one URL for both. There is nothing to turn on: the command always listens on your local network.

After **Done**, **Cancel** or the timeout, the command stops at once, and a second later the page closes itself if the browser allows it, as in the tab that `--open` opens. Browsers often keep a page open when it was opened in a tab you were already using; then the page says that you can close it.

While the page is open, it keeps your drawing from getting lost:

- **A reload goes on from your drawing.** The page keeps it in the tab (`sessionStorage`), so a reload, also the one a phone does after dropping a tab in the background, shows what you drew. Undo starts again from there. Closing the tab, or opening the URL in another one, does not carry the drawing over.
- **It tells you before the time is up**, at 2 minutes and at 30 seconds left.
- **Cancel asks first** when the drawing has changed since the page opened.
- **When the time runs out, a drawing in progress is saved** as `<yyyyMMdd-HHmmss>-<title>-snapshot.png`, not as a drawing you sent. For this, the page hands it to the command when the page goes to the background and during the last 30 seconds; what did not reach the command is not saved.

```sh
rakugaki --title "Sketch the dashboard layout"
```

If you add `--open`, the page that opens on the computer shows the `url=` as text with a **Copy URL** button, for sending it to your phone. If the computer has no network address, the command listens on `127.0.0.1` only and prints a note: then only this computer can open the URL.

The page is reachable from your network while it is open, so read [Safety](#safety) first, and do not use it on a shared or public Wi-Fi.

- **The page has no edges.** Without `--size` or `--background`, you draw on an infinite canvas: move it with two fingers or the mouse wheel, and pinch to zoom. The button that shows the zoom opens **−**, **100%**, **+** and **Show everything**, which brings everything drawn into view. `png=` is what is drawn with a margin of 16 around it, made smaller to fit when a side is over 4000 px; an empty drawing is 1×1. To draw on a paper of a fixed size, pass `--size`.
- **Text.** The text tool writes words where you press: Enter starts a new line, Escape or a press elsewhere ends it. Double-press a text with the edit tool to change its words.

## Mark up a screenshot

Pass a picture with `--background`, and the page shows it under the pen: mark what you want changed (in red at first) and press **Done**. The agent gets the picture with your marks on it. Use it for feedback on a screen the agent built.

```sh
rakugaki --open --background shot.png --format both --title "Mark up what you want changed"
```

- **What comes back.** `png=` is the picture with the marks on it, the same size as the picture. With `--format both` (or `--format svg`) `svg=` is the marks only. Standard output has the same lines as without `--background`.
- **Coordinates are pixels of the picture.** The drawing is the size of the picture, so a point in the SVG is the pixel of the picture under it (divide by the `devicePixelRatio` of the screenshot for CSS pixels).
- **PNG or JPEG**, up to 16384 px a side, 40 million pixels and 20 MB. A JPEG turned by its Exif orientation is refused; save it upright as a PNG.
- **A tall picture** (a full-page screenshot) is shown as wide as the page and scrolls up and down. You can zoom in to mark small things.
- **The picture is on the network too.** The picture is served at the same URL as the page, so anyone on the same network who knows the URL can see it until you press **Done**, and it is not encrypted. The command says so when it starts. Do not mark up a private screen on a shared or public Wi-Fi.
- **No `--size`.** The drawing gets the size of the picture, so `--background` and `--size` cannot be used together (exit code 2).
- **Red first.** The pen starts in red on a picture, so the marks stand out; black, blue and green are there too.

## Start from a draft

Pass `--draft` a JSON file of shapes, and the page opens with them on it, with all of them in view: a draft that the agent laid out, for the person to move, change, draw over and send with **Done**. While the page is open, the agent changes the drawing with [`rakugaki call`](#rakugaki-call) as the person asks in the chat, and the change shows on the page at once.

```sh
rakugaki --draft draft.json --timeout 1800 --title "Draft of the login screen"
```

```json
{
  "add": [
    { "id": "header", "rect": { "x": 40, "y": 40, "width": 1200, "height": 120 } },
    {
      "id": "login-button",
      "rect": { "x": 490, "y": 700, "width": 300, "height": 90, "radius": 16 },
      "style": { "strokeStyle": "#1d4ed8" }
    }
  ]
}
```

- **The file is the input of `path2draw_edit_shapes`.** A shape is a `rect`, an `ellipse`, a `line`, a `polyline` or SVG path data, in drawing units (x to the right and y down; on the infinite canvas, from the top-left of the first view, just below the buttons, and about 1280×960 fits a computer screen; with `--size`, from the top-left corner of the paper). An `id` names a shape for later calls. A shape can also be a `text` (`{ value, x, y, size, family }`, colored by `style.fillStyle`), to label a part. Without a `style`, a shape is drawn with the pen the person starts with (black and thin; red on a `--background` picture; the thin line is wider on a larger paper), and a `style` without a `lineWidth` gets the width of that pen. Up to 100 items in each of `add`, `change` and `remove`, and up to 1000 points in a `polyline`.
- **It is checked twice.** When the command starts, it checks that the file can be read, is a JSON object and is at most 5 MB (exit code 2 otherwise, with one line on standard error). When the page opens, it checks the shapes as the tool does: if one is wrong, it places none of them and says why at the top of the page, and the person can still draw.
- **Undo does not remove the draft.** The history starts with the draft on the page; **Undo** takes back only what the person and the agent did after it.
- **Each page places it.** A page opened later (on the phone after this computer) starts from the draft too, not from what was drawn on the other page. A reload in the same tab goes on from what was drawn there.
- **With `--background`**, the draft is drawn on the picture, in its pixels.
- **Give it time.** The command still stops after `--timeout` (600 seconds by default). For a talk in the chat, pass a longer one, such as `--timeout 1800` (30 minutes).

## Reference

```text
rakugaki [options]
```

<!-- generated:options -->

| Option                          | Meaning                                                                                                                                                                                       |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--title <text>`                | One line at the top of the page, such as what to draw (up to 200 characters). It also names the files: `--title login` writes `<yyyyMMdd-HHmmss>-login.png` (`…-drawing.png` without it).     |
| `--background <file>`           | A PNG or JPEG to draw on, such as a screenshot. The drawing gets its size, and `png=` has the picture under the marks. Not with `--size` (exit code 2).                                       |
| `--draft <file>`                | Shapes the drawing starts with: a JSON file of the input of `path2draw_edit_shapes` (`rakugaki call`), up to 5 MB. The person can change them; **Undo** does not remove them.                 |
| `--size <WxH>`                  | A paper of this size, 100–4000 per side, such as `1280x960`. Without it, an infinite canvas: `png=` has what is drawn, up to 4000 px a side. Above 1280x960 (960x1280 if taller), it scrolls. |
| `--format <f>`                  | `png` (the default), `svg` or `both`: which files to write. Standard output lists the files that were written.                                                                                |
| `-o <folder>`, `--out <folder>` | The folder to write to (default: the folder you run the command in), made if missing. The name comes from `--title`; a file of the same name is never replaced (`-2`, `-3`, ... is added).    |
| `--open`                        | Open the page in this computer's default browser.                                                                                                                                             |
| `--port <n>`                    | The port to listen on (default: any free port).                                                                                                                                               |
| `--timeout <sec>`               | How long to wait for the drawing (default 600, maximum 86400). Exits with code 124 when time runs out.                                                                                        |
| `-h`, `--help`                  | Show the help.                                                                                                                                                                                |

<!-- /generated:options -->

**File names.** The files are named `<yyyyMMdd-HHmmss>-<title>.png` (and `.svg`), after the local time of **Done** and `--title`, in the folder of `-o` (the current folder by default; it is made if missing):

| Command                                    | Writes                                     |
| ------------------------------------------ | ------------------------------------------ |
| `rakugaki --title login`                   | `./20261213-071530-login.png`              |
| `rakugaki`                                 | `./20261213-071530-drawing.png`            |
| `rakugaki -o shots --title "Login screen"` | `./shots/20261213-071530-Login-screen.png` |
| `rakugaki --title "ログイン画面"`          | `./20261213-071530-ログイン画面.png`       |

- **Never replaced.** When a file of that name is already there, `-2`, `-3`, ... is added: `20261213-071530-login-2.png`. With `--format both` the PNG and the SVG get the same number, and the number is picked so that neither name is taken (a PNG and an SVG of the same name are always from the same drawing). `png=` and `svg=` print the names that were written.
- **What the title becomes.** The page shows the title as it is; only the file name is changed. Letters and digits of any language (Japanese stays as it is), `-`, `_` and `.` are kept. Every other character (spaces, `/`, `\`, control characters, `: * ? " < > |`, punctuation, emoji) becomes `-`, and a run of them becomes one `-`. `-` and `.` are trimmed from both ends, a trailing `.png` or `.svg` is dropped, and the title part is cut to 120 bytes of UTF-8 (40 Japanese characters). A title with nothing left becomes `drawing`.
- **`-o` is a folder.** The file name always comes from `--title`. A value that ends with `.png` or `.svg`, a path to a file that is not a folder, or a folder that cannot be written is exit code 2, before a URL is given.

**When the time runs out.** The exit code is 124 and standard output is empty. If the page had handed over a drawing in progress, it is saved as a PNG in the folder of `-o` (whatever `--format` is), and standard error ends with:

```text
Waited 600 seconds; nothing was sent
The drawing as the page last had it was saved (the user did not press Done):
snapshot=/path/to/app/20261213-071530-login-snapshot.png
```

**Options that were removed.** Giving one exits with code 2 and says what to use instead:

| Removed                      | Use instead                                                                  |
| ---------------------------- | ---------------------------------------------------------------------------- |
| `--description`, `--message` | `--title <text>`                                                             |
| `--save <folder>/<name>`     | `-o <folder> --title <name>`                                                 |
| `--name <name>`              | `--title <name>`                                                             |
| `--image <file>`             | `--background <file>`                                                        |
| `--colors <list>`            | Nothing: the page offers black, red, blue and green                          |
| `--lan`, `--host`            | Nothing: the command always listens on the local network ([Safety](#safety)) |

**Output.** Standard error carries the human-readable part:

```text
url=http://192.168.0.12:53210/?t=<token>
Note: rakugaki listens on the local network, without encryption. Anyone on the same network who knows this URL can open it until the drawing is sent.
```

The `url=` has the first network address of this computer (a home or office one such as `192.168.x.x` or `10.x.x.x` before the others), so a phone and this computer can both open it. With no network address it is on `127.0.0.1`, and a note says that only this computer can open it. To use another address, set the environment variable `RAKUGAKI_LAN_ADDRESS` (see [Troubleshooting](#troubleshooting)).

Standard output carries only `key=value` lines, and only when a drawing was received. Only the files that were written are listed:

```text
png=<absolute path to the .png>
svg=<absolute path to the .svg>      (only with --format svg or both)
strokes=<number of strokes and texts>
```

The PNG is for looking at. The SVG has one `<path>` per stroke, with coordinates, color and width, and one `<text>` per text the user wrote, with its words, one `<tspan>` per line. If the user presses **Done** on an empty page, the exit code is still 0 and `strokes=0`.

**Exit codes.**

<!-- generated:exit-codes -->

| Code | Meaning                                                                                                    |
| ---- | ---------------------------------------------------------------------------------------------------------- |
| 0    | A drawing was received.                                                                                    |
| 1    | Failed (port in use, cannot write, ...).                                                                   |
| 2    | Bad arguments.                                                                                             |
| 3    | The user pressed **Cancel**.                                                                               |
| 124  | Timed out; nothing was sent. A drawing in progress is saved as a snapshot (`snapshot=` on standard error). |
| 130  | Interrupted (SIGINT or SIGTERM).                                                                           |

<!-- /generated:exit-codes -->

### `rakugaki call`

```text
rakugaki call <url> <tool> [<json>|-]
rakugaki call <url> --list
```

While the page is open, the agent that started rakugaki (or any command on this computer) can run a tool in it, with the `url=` that rakugaki printed. The result is printed to standard output as one line of JSON. `<json>` is the input of the tool (default `{}`); `-` reads it from standard input. `--list` prints the tools of the page as `{"tools": [{"name", "description", "inputSchema", ...}]}`.

| Tool                               | Input                           | Result                                                                                                                                                                                |
| ---------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path2draw_read_drawing`           | `{}`, or `{"ids": [...]}`       | The size of the paper (on the infinite canvas, `infinite: true` and the part in view), each shape with its `id`, `bounds`, `style` and `text`, `selectedIds`, and what can be undone. |
| `path2draw_edit_shapes`            | `{"add", "change", "remove"}`   | Adds, changes (`moveBy`, a new form, `style`, …) and removes shapes in one call, and gives the ids and the new state. A wrong item gives `{"error", "issues"}` and nothing changes.   |
| `path2draw_undo`, `path2draw_redo` | `{"steps": n}` (default 1)      | Goes back or forward in the history, which the person's strokes share, and gives the new state.                                                                                       |
| `path2draw_export`                 | `{"format": "svg"}` or `"json"` | The drawing as SVG text, or as the saved drawing of path2draw.                                                                                                                        |
| `rakugaki_snapshot`                | `{}`                            | `{"png": "<absolute path>"}`: the drawing now, as the PNG that **Done** would give, written as `<yyyyMMdd-HHmmss>-<title>-snapshot.png` in the `-o` folder.                           |

The `path2draw_` tools are the ones of [path2draw](https://www.npmjs.com/package/path2draw) (`path2draw/agent`): `--list` prints their descriptions and input schemas, and places and sizes are in drawing units. After a change, the page says that the agent changed the drawing; after a read or a snapshot, that the agent looked at it.

- **The page opened last runs it.** If the page is open on a phone and on this computer, the one opened last gets the calls, and the other says so. When the page opened last is closed, the other one gets them again within a minute. A call made before any page is open waits until one is, and a call is dropped when `rakugaki call` is stopped before a page runs it.
- **It waits.** A call returns when the page has run it, one call at a time, in order. It has no timeout of its own; it ends when the drawing session ends.
- **Only the person finishes.** No tool presses **Done** or **Cancel**.

| Code | Meaning                                                                                  |
| ---- | ---------------------------------------------------------------------------------------- |
| 0    | The result was printed. A tool that failed prints `{"error": "..."}` with this code too. |
| 1    | Failed (the server refused the call, such as a wrong token).                             |
| 2    | Bad arguments (not the `url=` of rakugaki, an input that is not a JSON object).          |
| 3    | The drawing session has ended (or nothing listens on the port); the tool was not run.    |

## Safety

rakugaki starts a small web server for as long as the page is open. What it does and does not do:

- **The command is reachable from your local network.** So that one URL works on a phone and on this computer, the server listens on `0.0.0.0`, and anyone on the same network who knows the URL can open the page and send a drawing until the first **Done** or **Cancel**. The traffic is plain HTTP, so it is not encrypted. The command prints a note about this every time it starts. **Do not use it on a shared or public Wi-Fi.** With no network address (offline), the server listens on `127.0.0.1` only and says so.
- **Every request needs a secret token.** The URL contains a random 128-bit token (`?t=...`), also on localhost. A request without the right token gets a `404` for the page and a `403` for a drawing. The token exists only in memory and in the printed URL; treat the URL like a password while the page is open. The server also rejects requests whose `Host` or `Origin` header is not its own address, which blocks other web pages from talking to it.
- **`rakugaki call` works only from this computer.** The server takes a call only from `127.0.0.1` (or `::1`), with `Host` `127.0.0.1` or `localhost`, no `Origin` header (so a web page cannot make one), and the token. Someone on the network who has the URL cannot make calls. But, as with **Done**, they can open the page and answer the calls in place of yours: the agent may then get a drawing that is not the one on your screen.
- **It accepts a single drawing.** After the first **Done** or **Cancel**, the command saves the files, closes the server and exits. Later requests get `409`, and then nothing is listening.
- **It stops by itself.** After the timeout (600 seconds by default) the command exits with code 124, and the page says that time is up. A drawing in progress that the page had handed over is saved as a snapshot.
- **A drawing in progress reaches the command before Done.** The page sends it when the page goes to the background and during the last 30 seconds, to the same URL with the same token, not encrypted. The command keeps only the last one, in memory, and writes it to a file only when the time runs out; on **Done** or **Cancel** it is dropped.
- **It makes no external connections.** The page loads nothing from the internet (its content security policy only allows talking to itself), there is no telemetry, and the command makes no network calls other than serving the page.
- **The drawing is treated as untrusted input.** The page sends the SVG text and a canvas-rendered PNG. The command accepts the SVG only if it has nothing but `svg`, `rect`, `path`, `text` and `tspan` elements with a short list of allowed attributes (and, in a `tspan`, escaped words), and accepts the PNG only after checking its PNG signature, byte size limit, chunk structure (`IHDR`, `IDAT`, `IEND`), and `IHDR` dimensions against the size of the paper (on the infinite canvas, up to 4000 px a side).
- **`--background` goes over the network, too.** The picture is served at the same URL, with the same token, so anyone on the same network who knows the URL can see it until the drawing is sent, and it is not encrypted. The command says so when it starts. Do not mark up a private screen on a shared or public Wi-Fi.
- **The drawing stays on disk, where you ran it.** The files are written to the current folder (or to `-o`), are never written over an existing file, and are not deleted afterwards. Delete them when you no longer need them.
- **In a git repository, the files land in your working tree.** They show up as untracked files, and `git add -A` would commit them. Add `/[0-9]*-*.png` and `/[0-9]*-*.svg` (or a folder you pass to `-o`, such as `sketches/`) to `.gitignore`, or pass `-o` a folder outside the repository.
- **The title is plain text.** The page shows `--title` with `textContent`, never as HTML, and the file name made from it cannot leave the `-o` folder (`/` and `\` become `-`).

To report a security problem, see [SECURITY.md](../SECURITY.md).

## Troubleshooting

- **The phone cannot open the URL.** Check, in this order:
  1. The phone and the computer are on the **same Wi-Fi** (not a guest network, not mobile data).
  2. The router does not use **client isolation** (also called AP isolation), which stops devices on the same Wi-Fi from reaching each other.
  3. The computer's **firewall** allows incoming connections for `node`. On macOS, allow it when the prompt appears.
  4. `url=` shows an address the phone can reach. With a VPN or several network adapters the automatically chosen address can be wrong; set the right one in the environment variable `RAKUGAKI_LAN_ADDRESS` (for example `RAKUGAKI_LAN_ADDRESS=192.168.0.12 rakugaki`); the command then prints it in `url=` and accepts requests for it.
- **It timed out (exit code 124).** Nothing was sent. If standard error has `snapshot=`, that PNG is the drawing as the page last had it, and you can use it. Otherwise nothing was saved. Run it again, or give it more time with `--timeout`.
- **The port is in use (exit code 1).** Leave out `--port` to use a free port, or pick another one.
- **`--open` does nothing.** When the command that opens the browser fails, rakugaki says `Could not open the browser`. With or without that line, the URL is printed, so open it by hand.
