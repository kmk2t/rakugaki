---
name: rakugaki
description: Ask the user to hand-draw a rough sketch in their browser and read it back as a PNG. Use when how a screen, layout, shape or diagram should look is hard to put into words ("let me draw it", "I'll sketch it"), or when you are about to ask a text question about composition or positioning that a quick drawing would answer better. Also use it to have the user mark up a screenshot of a screen you built or changed, and to put a draft of a layout or diagram on the page yourself and change it as the user asks in the chat.
---

# rakugaki: let the user draw what is hard to say

Some things are easier to draw than to describe: a screen layout, the arrangement of objects, a shape, a flow. The `rakugaki` command starts a small local drawing page, waits until the user presses Done, then gives you the drawing as a PNG (and an SVG).

Reply in the user's language.

## Before you run it

- **If `rakugaki` is not found** (the plugin puts it on the `PATH` of Claude Code's shell only), run the copy that comes with this skill: `node <folder of this SKILL.md>/../../bin/rakugaki`, with the same arguments, also for `rakugaki call`.
- **The tools are named differently in each agent.** "Read the file" below means your tool that shows an image to you (`Read`, `view_image`, ...), and "in the background" means any way to start a command, read its output while it runs, and wait for it to exit.
- **If your image tool can read only some folders** (such as the workspace), and you run the command from elsewhere, pass `-o <folder it can read>`: the PNG and SVG are written there.

## Steps

1. **Do not ask where they will draw.** One URL works on both the phone and this computer (the same Wi-Fi), so there is nothing to choose.
2. **Run `rakugaki`** without `--open`. Always pass `--title` with the request to the user in one sentence (up to 200 characters, in the user's language, e.g. "Draw a rough layout of the login screen"). It is shown at the top of the page and also names the file (`<yyyyMMdd-HHmmss>-Draw-a-rough-layout-of-the-login-screen.png`):

   ```sh
   rakugaki --title "<request in one sentence>"
   ```

   It waits until the user finishes (the default limit is 600 seconds). Run it so it can wait that long: in the background, or with a tool timeout of at least 10 minutes. Run the command as it is, without a pipe or a redirect (no `| head`, no `> file`): a pipe holds back the `url=` line until the command exits. Read the output of the background task.
3. **Give the user the URL in your reply, right away** (a second or so after the start; do not wait for the process to exit). The URL is printed to the standard error output as `url=`. Read the output, take the value after `url=`, and put it **on a line of its own, as plain text** (not in a code block or backticks, with no text on the same line), so the user can tap or click it. Then say in one or two sentences: open the URL on your phone (same Wi-Fi) or on this computer, draw, and press Done. Add one sentence: _anyone on the same network who knows this URL can open it._
   - The user may be on a phone, away from this computer, and cannot read a QR code on the same screen. Do not send a QR code, an image or a screenshot of one; the URL is all they need.
   - If the output says `no network address found`, the URL works on this computer only: say so.
4. **Wait for the process to exit**, then act on the exit code:
   - `0`: received. Standard output has `png=<path>` and `strokes=<n>`. Read the `png` file, say in one short sentence what you understood is drawn, and ask whether that matches what they meant. If you need exact structure or coordinates, run it again with `--format both` and read the `svg=` file too. `strokes=0` means the user pressed Done with a blank canvas; ask whether to try again.
   - `3`: the user cancelled. Do not start it again; continue without a drawing.
   - `124`: timed out; nothing was sent. If standard error has `snapshot=<path>`, that file is the drawing as the page last had it (the user did not press Done): read it, say in one sentence what you see, and ask whether to go on with it or to draw again. Without `snapshot=`, ask whether to start it again.
   - anything else (`1` failed, `2` bad arguments, `130` interrupted): show the standard error output to the user and stop.
5. **Keep the drawing out of commits.** The files are written to the current folder (a file of the same name is never replaced; `-2` is added). When that folder is a git repository, do not `git add` or commit them unless the user asks, and do not delete them either: they are the user's.

## Marking up a screenshot

Use this when the user wants to point at things on a screen that already exists ("this button is too small", "less space here", "I want to draw on a screenshot"), or when you have built or changed a UI and want the user's feedback on how it looks (instead of asking in words where to change it). To ask for a shape from nothing, draw without an image, as in the steps above.

1. **Get a PNG of the screen:** take a screenshot with your browser tool, or use the file the user gave you (PNG or JPEG). One screen or the whole page both work; a tall page is shown fit to the width and scrolls. Note the `devicePixelRatio` of the screenshot.
2. **Run `rakugaki` with `--open`, `--background`, `--format both` and `--title`**, in the same way as step 2 above (a long wait, no output redirect). `--format both` also writes the SVG, which has the places of the marks.

   ```sh
   rakugaki --open --background <png> --format both --title "<request in one sentence>"
   ```

   A browser opens on this computer. The screenshot is on the same URL as any drawing (the network address in `url=`), so tell the user that the screenshot can be seen by anyone on the same network who knows the URL until they press Done; if they say the screen is private, do not start it and ask in words. Do not give the phone URL or a QR code. Say in one sentence: mark up the screenshot in the browser that just opened on this computer, and press Done. If the output says `Could not open the browser`, give the `url=` line **on a line of its own, as plain text**. If the user does not seem to be at this computer, do not start it; ask in words, or ask for a drawing without an image.
3. **Wait for the process to exit** and act on the exit code as in step 4 above (`3` cancelled, `124` timed out). On `0`, standard output has `png=<path>`, `svg=<path>` and `strokes=<n>`:
   - Read the `png` file. It is your screenshot with the user's marks on it, red unless they changed the color. Say back what you understood, one line per mark ("1. make this button larger, 2. less space above the title"), and ask whether that is right **before changing anything**.
   - When you need exact places, read the `svg` file: the marks only, in the pixels of the image you passed. Divide by the `devicePixelRatio` to get CSS pixels, and find the elements there.
   - `strokes=0` means Done without any mark: ask whether nothing needs to change.
4. Keep the files out of commits, as in step 5 above.

## Putting a draft on the page and changing it in the chat

Use this when you can lay out the shapes faster than the user can draw them (the boxes of a screen, the parts of a diagram), or when the user asks for a draft. You put the draft on the page; the user looks at it on their phone or this computer and tells you in this chat what to change ("move this button to the right"); you change it on the open page, and they see it at once. The user presses Done when it looks right.

1. **Write the draft** to a JSON file in a new temporary folder (`mktemp -d`), outside the repository, so that no old draft is read in its place: the input of the tool `path2draw_edit_shapes`.

   ```json
   {"add": [
     {"id": "header", "rect": {"x": 40, "y": 40, "width": 1200, "height": 120}},
     {"id": "login-button", "rect": {"x": 490, "y": 700, "width": 300, "height": 90, "radius": 16},
      "style": {"strokeStyle": "#1d4ed8"}}
   ]}
   ```

   - The page is an infinite canvas (a paper of that size when you pass `--size`), with x to the right and y down. (0, 0) is at the top left of the first view, just below the buttons of the page: place the shapes within about 1280 wide and 960 high from there. The page opens showing all of the draft.
   - Each shape has exactly one of `rect` (`x`, `y`, `width`, `height`, `radius`), `ellipse` (`cx`, `cy`, `rx`, `ry`), `line` (`x1`, `y1`, `x2`, `y2`), `polyline` (`points` as `[[x, y], ...]`, `closed`) or `path` (SVG path data).
   - Give each shape an `id` that says what it is (`login-button`). To label a part on the page, add a shape with `text` (`{"value": "Login", "x": 120, "y": 120}`), colored with `style.fillStyle`. The user can also write words on the page with the text tool, and `path2draw_read_drawing` gives them as the `text` of the shape.
   - Draw in the page's colors, so that the user can match them: leave `style` out (the user's pen: black and thin, red on a `--background` picture), or set `strokeStyle` (and `fillStyle` for a filled shape) to black `#111111`, red `#c81e1e`, blue `#1d4ed8` or green `#15803d`. Set `lineWidth` only on the infinite canvas (no `--size`, no `--background`): 5 is thin and 14 thick. Elsewhere leave it out, and the shape gets the page's thin pen.
   - One file or call takes up to 100 items in each of `add`, `change` and `remove`, and up to 1000 points in a `polyline`.
2. **Run `rakugaki` with `--draft`, `--timeout 1800` and `--title`** in the background, as in step 2 of the steps above, and give the URL as in step 3. Say in one or two sentences: the draft is on the page; tell me here what to change, and press Done when it looks right.

   ```sh
   rakugaki --draft <file> --timeout 1800 --title "<what the draft is, in one sentence>"
   ```

3. **For each change the user asks for**, run these with the `url=` value, each in the background as well (a call waits while the page is asleep on a phone), and read each output when it finishes:
   1. `rakugaki call <url> path2draw_read_drawing` gives every shape with its `id` and `bounds` (and the `text` of a text the user wrote), and `selectedIds`. On the infinite canvas it also gives `"infinite": true` and the part the user sees now as `x`, `y`, `width` and `height`: add new shapes there, away from its top and bottom edges, where the buttons lie. When the user says "this" or "that", they mean the shapes in `selectedIds`; if none are selected and the words do not name a shape, ask which one. Read it every time: the user moves and draws too, and a page opened again on another screen starts from the draft, without the changes made on the first one.
      - If the first read has no shapes, the page could not place the draft: send the file with `rakugaki call <url> path2draw_edit_shapes - < <file>`, fix the item its `error` names, and send it again.
   2. `rakugaki call <url> path2draw_edit_shapes '<json>'` makes the change: `{"change": [{"id": "login-button", "moveBy": {"dx": 200, "dy": 0}}]}` moves a shape, a `rect` (or another form) in a `change` item draws it again, `style` repaints it, and `add` and `remove` (a list of ids) add and take away shapes, all in one call. A shape that has been moved keeps its move when it is drawn again: pass `"transform": [1, 0, 0, 1, 0, 0]` in the same item to draw it at the place the form says. A result with `error` changed nothing: fix the item it names (`change[0].moveBy`) and call again.
   3. `rakugaki call <url> rakugaki_snapshot` gives `{"png": "<path>"}`. Read that PNG and check that the drawing shows what the user asked for. Then say in one sentence what you changed.

   To take a change back, pass the `undoSteps` of its result: `rakugaki call <url> path2draw_undo '{"steps": <undoSteps>}'`. The user's own strokes are in the same history, so undo only right after your change, and read what its result says is left. `rakugaki call <url> --list` prints every tool with its input schema when you need more than this.
4. **The user finishes.** Only the user can press Done or Cancel. Then the `rakugaki --draft` process exits: act on its exit code as in step 4 of the steps above. A `rakugaki call` that exits with code `3` means the drawing session has ended: wait for that exit code instead of calling again. Keep the drawing and the snapshots out of commits, as in step 5 above.

The same calls work on a screenshot under `--background`: the paper is then the picture, in its pixels, and you can circle a part with an `ellipse` in red.

## Notes

- The drawing is rough on purpose. Treat it as intent (positions, proportions, relationships), not exact pixels.
- `rakugaki` makes no network calls of its own and sends no telemetry.
