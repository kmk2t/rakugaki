# Changelog

What changed in each version of `rakugaki`, the npm package with the command and the Claude Code plugin. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

The package is 0.x, so the options and the output of the command may change in any release; a change that breaks existing use is marked **Breaking**.

## [Unreleased]

## [0.0.2] - 2026-12-13

- The Claude Code plugin is now installed from the npm package, at the version that the marketplace names, and no longer from the files of the repository. Nothing changes in how you add the marketplace or install the plugin.
- On the drawing page, a Fill colour now also fills what the pen draws: a pen line that does not end where it starts is filled as if its last point were joined to its first, and the line itself stays open. Before, only rectangles were filled. With Fill set to None (the default), nothing changes.
- The drawing is sharper on screens whose pixel ratio is not a whole number (a phone at 2.625, a browser zoomed to 125%): the page draws at the pixels the browser shows.

## [0.0.1] - 2026-12-13

- The first release. The command `rakugaki` prints the URL of a drawing page served from your computer, waits until the drawing is done in a browser on that computer or on a phone on the same network, and saves it as a PNG (and an SVG with `--format svg` or `both`). `--background` puts a screenshot under the pen to mark up.
- The package is also the Claude Code plugin rakugaki, whose skill asks you for a sketch when a look is hard to put into words.
