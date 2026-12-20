<h1 align="center">rakugaki</h1>

<p align="center">
  <b>Let your coding agent ask you for a sketch.</b><br>
  Some things are easier to draw than to describe. rakugaki opens a small drawing page in your browser, on your computer or your phone,<br>
  and hands what you drew back to the agent as a PNG (and an SVG when it asks for one).
</p>

<p align="center">
  <a href="https://github.com/kmk2t/rakugaki/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2022-brightgreen" alt="Node.js 22 or later">
</p>

<p align="center"><a href="https://github.com/kmk2t/rakugaki/blob/main/README.ja.md">日本語</a></p>

<p align="center">
  <img src="https://raw.githubusercontent.com/kmk2t/rakugaki/main/media/demo.gif" width="900" alt="The agent runs the command, the user sketches a dashboard in the browser and presses Done, and the command prints the path of the PNG">
</p>

rakugaki is a Claude Code plugin with one skill: when a layout, a shape or a diagram is hard to put into words, Claude asks you to draw it. Everything stays on your machine: the page is served from your computer, nothing is uploaded, and there is no telemetry.

## Install

In Claude Code, add the marketplace and install the plugin. There is nothing to build (it needs Node.js 22 or later):

```text
/plugin marketplace add kmk2t/rakugaki
/plugin install rakugaki@rakugaki
```

Or put it in your user settings (`~/.claude/settings.json`), and the next session installs it:

<!-- generated:settings -->

```json
{
  "extraKnownMarketplaces": {
    "rakugaki": {
      "source": { "source": "github", "repo": "kmk2t/rakugaki" },
      "autoUpdate": true
    }
  },
  "enabledPlugins": { "rakugaki@rakugaki": true }
}
```

<!-- /generated:settings -->

To let Claude run the command without asking each time, also add `"Bash(rakugaki:*)"` to `permissions.allow` there. How it updates: [Install](https://github.com/kmk2t/rakugaki/blob/main/docs/rakugaki.md#install) in the manual.

### Without Claude Code

The command is also the npm package [`rakugaki`](https://www.npmjs.com/package/rakugaki), for your own terminal or for another agent ([Use it from another agent](#use-it-from-another-agent)):

```sh
npm install -g rakugaki
rakugaki --open --title "Sketch the dashboard layout"
```

Or run it once without installing it: `npx rakugaki --open --title "Sketch the dashboard layout"`.

## Ask for a sketch

Just say it:

- _"Let me sketch the dashboard layout."_
- _"I'll draw the shape I want for the logo."_
- _"Let me draw how these three services talk to each other."_

Claude also offers it by itself when it is about to ask you a question about positions or composition that a quick drawing would answer better.

## What happens

1. **Claude gives you a URL.** It runs `rakugaki --title "Sketch the dashboard layout"`, which starts a small page on your computer, and puts the URL in its reply. The `--title` text is the one line shown at the top of the drawing page, so you can see what to draw even on your phone, where the chat is out of sight. It also names the file.
2. **You draw, on your computer or your phone.** Open the URL in a browser on this computer and draw with the mouse, or on your phone (on the same Wi-Fi) and draw with your finger. Pen, lines, boxes, two erasers, move and edit, colors and widths, undo and redo.
3. **You press Done, and Claude reads the drawing.** The command saves a PNG and exits; Claude tells you what it understood and asks whether that is what you meant. **Cancel** stops without a drawing.

<p align="center">
  <img src="https://raw.githubusercontent.com/kmk2t/rakugaki/main/media/phone.png" width="900" alt="The drawing page on a computer shows the URL to open on a phone; the same page on a phone, held sideways, with the sketch drawn by finger">
</p>

What comes back is a PNG in the folder Claude works in, named after the time and the title (`20261206-022530-Sketch-the-dashboard-layout.png`; a file of the same name is never replaced), and [an SVG](https://github.com/kmk2t/rakugaki/blob/main/media/example.svg) with one `<path>` per stroke when Claude needs exact positions and sizes. The command prints:

```text
png=/path/to/project/20261206-022530-Sketch-the-dashboard-layout.png
strokes=12
```

In a git repository the files show up as untracked files: add `/[0-9]*-*.png` and `/[0-9]*-*.svg` to `.gitignore` ([Safety](https://github.com/kmk2t/rakugaki/blob/main/docs/rakugaki.md#safety)).

<p align="center">
  <img src="https://raw.githubusercontent.com/kmk2t/rakugaki/main/media/example.png" width="520" alt="A rough dashboard layout drawn in rakugaki: a sidebar, three cards, a chart, and a red circle around the third card">
</p>

While it is open, the page is reachable from your local network to anyone who knows the URL, so do not use it on a shared or public Wi-Fi ([Safety](https://github.com/kmk2t/rakugaki/blob/main/docs/rakugaki.md#safety)). When the phone cannot open the URL, see [Troubleshooting](https://github.com/kmk2t/rakugaki/blob/main/docs/rakugaki.md#troubleshooting).

## Mark up a screenshot

Ask Claude for your feedback on a screen it built, or point at one: _"Let me mark up the screenshot."_ Claude opens the screenshot under the pen in a browser on this computer; you circle and scribble what you want changed, press **Done**, and Claude lists what it read, one line per mark, before changing anything.

```sh
rakugaki --open --background shot.png --format both --title "Mark up what you want changed"
```

The screenshot is on your local network like the page, until you press **Done**. The sizes it takes: [Mark up a screenshot](https://github.com/kmk2t/rakugaki/blob/main/docs/rakugaki.md#mark-up-a-screenshot).

## Start from a draft

Ask Claude for a draft: _"Put a draft of the login screen on the page."_ Claude lays out the boxes and lines itself and gives you the URL. Open it and say in the chat what to change: _"move this button to the right"_ (select a shape on the page to say "this"). Claude changes the drawing on the page you have open, looks at it, and tells you what it changed. Move or draw things yourself too, and press **Done** when it looks right; only you press **Done** or **Cancel**.

```sh
rakugaki --draft draft.json --timeout 1800 --title "Draft of the login screen"
```

The draft is shapes you can move, not a picture. Claude changes them with `rakugaki call`, a command on this computer, so it works on your phone as well. How it works: [Start from a draft](https://github.com/kmk2t/rakugaki/blob/main/docs/rakugaki.md#start-from-a-draft).

## Use it from another agent

`rakugaki` is a plain command, so any agent that can run a shell command and look at an image file can use it (install it with `npm install -g rakugaki`, as in [Without Claude Code](#without-claude-code)). The command waits until you press **Done**, so the agent must run it in the background (or with a long tool timeout) and then read the `png=` file. Something like this in your `AGENTS.md`, or wherever your agent keeps its instructions, is enough:

```md
## Sketches

When a layout, a shape or a flow is hard to put into words, ask me to draw it.
Run `rakugaki --open --title "<what to draw>"` in the background:
it opens a drawing page and waits until I press Done (up to 10 minutes).
Then look at the image whose path follows `png=` in its output.
Exit code 3 means I cancelled, and 124 means it timed out.
```

## Options

Claude picks these for you; they are here for running `rakugaki` yourself or from another agent. The files are written to the current folder as `<yyyyMMdd-HHmmss>-<title>.png`: see [File names](https://github.com/kmk2t/rakugaki/blob/main/docs/rakugaki.md#reference).

<!-- generated:options -->

| Option                          | Meaning                                                                                                                                                                                                |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--title <text>`                | One line at the top of the page, such as what to draw (up to 200 characters). It also names the files: `--title login` writes `<yyyyMMdd-HHmmss>-login.png` (`…-drawing.png` without it).              |
| `--background <file>`           | A PNG or JPEG to draw on, such as a screenshot. The drawing gets its size, and `png=` has the picture under the marks. Not with `--size` (exit code 2).                                                |
| `--draft <file>`                | Shapes the drawing starts with: a JSON file of the input of `path2draw_edit_shapes` (`rakugaki call`), up to 5 MB. The person can change them; **Undo** does not remove them.                          |
| `--size <WxH>`                  | Fixes the size: 100–4000 per side, such as `1280x960`. Otherwise the person can change it on the page. Lines and erasers scale to it. Above 1280x960 (960x1280 if taller), the page scrolls both ways. |
| `--format <f>`                  | `png` (the default), `svg` or `both`: which files to write. Standard output lists the files that were written.                                                                                         |
| `-o <folder>`, `--out <folder>` | The folder to write to (default: the folder you run the command in), made if missing. The name comes from `--title`; a file of the same name is never replaced (`-2`, `-3`, ... is added).             |
| `--open`                        | Open the page in this computer's default browser.                                                                                                                                                      |
| `--port <n>`                    | The port to listen on (default: any free port).                                                                                                                                                        |
| `--timeout <sec>`               | How long to wait for the drawing (default 600, maximum 86400). Exits with code 124 when time runs out.                                                                                                 |
| `-h`, `--help`                  | Show the help.                                                                                                                                                                                         |

<!-- /generated:options -->

## More

- [The manual](https://github.com/kmk2t/rakugaki/blob/main/docs/rakugaki.md): the options, the output, the exit codes, [Safety](https://github.com/kmk2t/rakugaki/blob/main/docs/rakugaki.md#safety) and [Troubleshooting](https://github.com/kmk2t/rakugaki/blob/main/docs/rakugaki.md#troubleshooting).
- [What changed in each version](https://github.com/kmk2t/rakugaki/blob/main/CHANGELOG.md), [how it is built and checked](https://github.com/kmk2t/rakugaki/blob/main/CONTRIBUTING.md), and [reporting a security problem](https://github.com/kmk2t/rakugaki/blob/main/SECURITY.md).

## License

[MIT](https://github.com/kmk2t/rakugaki/blob/main/LICENSE). _rakugaki_ (落書き) is Japanese for a doodle. The drawing page bundles [path2draw](https://github.com/kmk2t/path2draw) (MIT); its license comes with the package, in `dist/THIRD-PARTY-LICENSES`.
