# Changelog

What changed in each version of `rakugaki`, the npm package with the command and the Claude Code plugin. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

The package is 0.x, so the options and the output of the command may change in any release; a change that breaks existing use is marked **Breaking**.

## [Unreleased]

The drawing page uses path2draw 0.0.29. Drawing and sending a sketch work as before. The page can look a little different: path2draw changed the spacing and the sizes of its bars and panels.

- **Clear** is a button beside Redo again, one press away. It was the last item of the menu of the eraser. Its notice now says "Started a new page".

- The page no longer registers the drawing tools with WebMCP. In a browser with WebMCP switched on, an agent of the browser could call them directly and go around what the page checks for the agent of the command: no change after the drawing is sent, and no style the command cannot take. The agent of the command reaches the tools as before.
- The tools tell the agent that what they return is untrusted (`untrustedContentHint`): the words of a drawing are data, not instructions.

## [0.0.10] - 2026-12-24

The drawing page uses path2draw 0.0.20. Very short bends in new pen strokes no longer shoot out to one side.

## [0.0.9] - 2026-12-23

The drawing page uses path2draw 0.0.16.

- With the move tool, the frame around the selected shapes has a round handle above it: drag it to rotate them (with Shift, in steps of 15 degrees; Escape during the drag puts them back). The PNG and the SVG have the shapes as turned, and the bar of the selected shapes is a little higher to leave room for the handle.

## [0.0.8] - 2026-12-23

The drawing page uses path2draw 0.0.15, which changes how the page looks.

- The drawing takes more of the page: the tools are in one row at the bottom, and the other buttons lie over the drawing. **Clear** is now at the end of the menu of the erasers, the zoom is one button that opens **−**, **100%**, **+** and **Show everything**, and some buttons have plainer words.
- Selected shapes have a bar beside them, to change their color, duplicate, delete or group them, or to select more.
- With the text tool, drag to set the size of a text, or use the two buttons beside the text field.
- The agent can put a text on the page, and make a group of shapes, with `--draft` and `path2draw_edit_shapes`.
- On the infinite canvas, a draft, or a page opened again, is shown clear of the buttons.
- The hint on an empty paper that is larger than a phone screen is no longer cut off.

## [0.0.7] - 2026-12-23

- When the time runs out, a drawing in progress is no longer lost: the command saves it as `<yyyyMMdd-HHmmss>-<title>-snapshot.png` and prints its path as `snapshot=` on standard error. The exit code is still 124 and standard output is still empty, since the user did not press **Done**. For this, the page hands the drawing to the command when it goes to the background and during the last 30 seconds; on **Done** or **Cancel** the command drops it.
- `--open` now says `Could not open the browser` when the command that opens the browser fails, not only when it cannot be started. To find this out, rakugaki waits up to 2 seconds for that command to end.

## [0.0.6] - 2026-12-23

- A reload of the drawing page (also the one a phone does after dropping a tab in the background) goes on from what you drew, instead of starting over from an empty page or the draft.
- The page now says when less than 2 minutes and less than 30 seconds are left.
- **Cancel** asks first when the drawing has changed since the page opened.
- A `-o` folder that cannot be written now ends the command with exit code 2 before it gives a URL, instead of failing after you pressed Done. If saving still fails, the page says so instead of asking you to press Done again.
- When the command refuses what a drawing holds, the page says why instead of asking you to press Done again.
- A request with the wrong token, host or origin is now refused before its body is read.
- The drawing page uses path2draw 0.0.12. Putting a picture into a drawing is turned off (rakugaki cannot take it; use `--background` to draw on a picture).

## [0.0.5] - 2026-12-23

- When a drawing is too large to send, the drawing page now says so and asks you to remove some strokes, instead of only asking you to press Done again.
- On a `--background` picture, a marked-up PNG over the size limit is now reported as too large (the page showed only that sending failed).
- Clearer wording on the drawing page (mostly Japanese) and in the Japanese README and manual.
- The skill now works in agents other than Claude Code: it says how to start the bundled command when `rakugaki` is not on the `PATH`, and where to save when the image viewer cannot read the current folder.

## [0.0.4] - 2026-12-21

- **Breaking:** without `--size` (and without `--background`), the drawing page is now an infinite canvas instead of a 1280×960 paper. It has no edges: two fingers or the mouse wheel move it, the zoom goes down to 10%, a grid of dots shows where you are, and a button at the end of the zoom buttons brings everything drawn into view. The buttons that swapped the sides of the paper and typed another size are gone; pass `--size` to draw on a paper (`--size 1280x960` is the paper that was the default).
- On the infinite canvas, `png=` (and the PNG of `rakugaki_snapshot`) is what is drawn with a margin of 16 around it, made smaller to fit when a side is over 4000 px; an empty drawing is 1×1. The SVG has the same box, whose top-left corner can be left of or above (0, 0). With `--size` and `--background`, both keep the size of the paper.
- A page opened with `--draft` on the infinite canvas shows all of the draft at first, also on a phone. `path2draw_read_drawing` gives `infinite: true` and the part the person sees now.
- New text tool on the drawing page: press where the words go, type (Enter starts a new line, and input methods work), and press Escape or elsewhere to end. Double-press a text with the edit tool to change it. The SVG has one `<text>` per text, `strokes=` counts it, and `path2draw_read_drawing` gives its words. On a `--background` picture or a `--size` paper other than 1280×960, the text grows with the lines.
- The drawing page uses path2draw 0.0.11.

## [0.0.3] - 2026-12-21

- New option `--draft <file>`: the page opens with the shapes of a JSON file on the paper, a draft that the agent laid out, and **Undo** does not take them away. While the page is open, the agent can now read, add, move, change and remove shapes with `rakugaki call` and the tools of path2draw (`path2draw_read_drawing`, `path2draw_edit_shapes`, `path2draw_undo`, `path2draw_redo`, `path2draw_export`), so you can ask it in the chat to change the drawing and see the change on the page at once. A shape that the agent adds with only a colour in its `style` is drawn with the pen width of the page, not as a thin line. The skill uses it to put a draft on the page and change it as you ask, and tells the agent to run the command without a pipe, so that the URL reaches you at once.
- New command `rakugaki call <url> <tool>`: while the drawing page is open, the agent that started rakugaki can run a tool in it from this computer and get the result as JSON. The first tool, `rakugaki_snapshot`, saves the drawing as it is now as a PNG, so the agent can look at it before the person presses Done. The page opened last runs the calls; a page opened before it says so.
- On the drawing page, you can now select several shapes and change them together. With the move tool, Shift + a press adds a shape to the selection or takes it out, and a drag that starts on empty paper draws a box that selects the shapes it touches; dragging one of the selected shapes moves them all, and a frame around them resizes them all. Ctrl or Cmd + A selects every shape. A press on empty paper with the move tool used to do nothing; it now starts the box, or clears the selection.
- On the drawing page, two fingers move the paper and pinch to zoom anywhere in the drawing area, also beside the paper, and the zoom bar no longer covers the paper at 100%.

## [0.0.2] - 2026-12-13

- The Claude Code plugin is now installed from the npm package, at the version that the marketplace names, and no longer from the files of the repository. Nothing changes in how you add the marketplace or install the plugin.
- On the drawing page, a Fill colour now also fills what the pen draws: a pen line that does not end where it starts is filled as if its last point were joined to its first, and the line itself stays open. Before, only rectangles were filled. With Fill set to None (the default), nothing changes.
- The drawing is sharper on screens whose pixel ratio is not a whole number (a phone at 2.625, a browser zoomed to 125%): the page draws at the pixels the browser shows.

## [0.0.1] - 2026-12-13

- The first release. The command `rakugaki` prints the URL of a drawing page served from your computer, waits until the drawing is done in a browser on that computer or on a phone on the same network, and saves it as a PNG (and an SVG with `--format svg` or `both`). `--background` puts a screenshot under the pen to mark up.
- The package is also the Claude Code plugin rakugaki, whose skill asks you for a sketch when a look is hard to put into words.
