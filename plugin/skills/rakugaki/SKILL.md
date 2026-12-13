---
name: rakugaki
description: Ask the user to hand-draw a rough sketch in their browser and read it back as a PNG. Use when how a screen, layout, shape or diagram should look is hard to put into words ("let me draw it", "I'll sketch it"), or when you are about to ask a text question about composition or positioning that a quick drawing would answer better. Also use it to have the user mark up a screenshot of a screen you built or changed.
---

# rakugaki: let the user draw what is hard to say

Some things are easier to draw than to describe: a screen layout, the arrangement of objects, a shape, a flow. The `rakugaki` command starts a small local drawing page, waits until the user presses Done, then gives you the drawing as a PNG (and an SVG).

Reply in the user's language.

## Steps

1. **Do not ask where they will draw.** One URL works on both the phone and this computer (the same Wi-Fi), so there is nothing to choose.
2. **Run `rakugaki`** without `--open`. Always pass `--title` with the request to the user in one sentence (up to 200 characters, in the user's language, e.g. "Draw a rough layout of the login screen"). It is shown at the top of the page and also names the file (`<yyyyMMdd-HHmmss>-Draw-a-rough-layout-of-the-login-screen.png`):

   ```sh
   rakugaki --title "<request in one sentence>"
   ```

   It waits until the user finishes (the default limit is 600 seconds). Run it so it can wait that long: use the background mode of your shell tool, or set the tool timeout to at least 10 minutes. Run the command as it is, without redirecting its output to a file, and read the output of the background task.
3. **Give the user the URL in your reply, right away** (a second or so after the start; do not wait for the process to exit). The URL is printed to the standard error output as `url=`. Read the output, take the value after `url=`, and put it **on a line of its own, as plain text** (not in a code block or backticks, with no text on the same line), so the user can tap or click it. Then say in one or two sentences: open the URL on your phone (same Wi-Fi) or on this computer, draw, and press Done. Add one sentence: _anyone on the same network who knows this URL can open it._
   - The user may be on a phone, away from this computer, and cannot read a QR code on the same screen. Do not send a QR code, an image or a screenshot of one; the URL is all they need.
   - If the output says `no network address found`, the URL works on this computer only: say so.
4. **Wait for the process to exit**, then act on the exit code:
   - `0`: received. Standard output has `png=<path>` and `strokes=<n>`. Read the `png` file with the Read tool, say in one short sentence what you understood is drawn, and ask whether that matches what they meant. If you need exact structure or coordinates, run it again with `--format both` and read the `svg=` file too. `strokes=0` means the user pressed Done with a blank canvas; ask whether to try again.
   - `3`: the user cancelled. Do not start it again; continue without a drawing.
   - `124`: timed out, nothing was saved. Ask whether to start it again.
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
   - Read the `png` file with the Read tool. It is your screenshot with the user's marks on it, red unless they changed the color. Say back what you understood, one line per mark ("1. make this button larger, 2. less space above the title"), and ask whether that is right **before changing anything**.
   - When you need exact places, read the `svg` file: the marks only, in the pixels of the image you passed. Divide by the `devicePixelRatio` to get CSS pixels, and find the elements there.
   - `strokes=0` means Done without any mark: ask whether nothing needs to change.
4. Keep the files out of commits, as in step 5 above.

## Notes

- The drawing is rough on purpose. Treat it as intent (positions, proportions, relationships), not exact pixels.
- `rakugaki` makes no network calls of its own and sends no telemetry.
