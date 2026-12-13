# Contributing

rakugaki is maintained by one person, and the repository is private for now. Changes are committed to `main` directly: there are no pull requests, no issues and no CI. `bun run check` (and `bun run check:browser` for a change of the page or the command) is what runs before a push.

The rest of this page is how the repository is built and checked.

## Development

You need Node 24 or newer and Bun (the version is pinned in `package.json`). The built command runs on Node 22 or newer.

```sh
bun install --frozen-lockfile
bun run build
bun run check
bun run check:browser
```

The repository is a Bun workspace with one package, `plugin/`. `bun install` at the root installs both, with one `bun.lock`. The root only writes and checks the docs and calls the scripts of `plugin/`; the build and the tests are in `plugin/`, and run there alone too (`cd plugin && bun run check`).

- `bun run check` at the root runs `bun run check` in `plugin/`, then `lint` (Biome on the root's own files) and `docs:check` (see [The docs](#the-docs)).
- `bun run check` in `plugin/` runs `lint` (Biome and knip), `typecheck` (`tsc`), `test` (unit tests in Node), `build:check` (see [The built command](#the-built-command)), `plugin:check` (see [The plugin](#the-plugin)), `pack:check` (npm metadata and tarball contents), and `licenses:check` (see [Dependencies](#dependencies)).
- `bun run check:browser` (at the root or in `plugin/`) runs the browser tests (`plugin/src/web/*.browser.test.ts`, in Chromium) and the end-to-end tests (`*.e2e*.test.ts`). These exercise the built command in Chromium and run it offline with `npx` from the npm tarball. Install the browser once with `bunx playwright install chromium`.
- Set `PW_TEST_CONNECT_WS_ENDPOINT` to the address of a Playwright browser server that is already running (in a sandbox that cannot start a browser, for example), and the browser tests use that browser instead of starting one.
- `plugin/testing/e2e-limit-reporter.mjs` can fail a run of the browser tests that takes too long, by the environment variables it reads (`E2E_BUDGET_FIXED_SECONDS`, `E2E_BUDGET_SECONDS_PER_TEST`, `E2E_TEST_LIMIT_SECONDS`, `E2E_FILE_LIMIT_SECONDS`). None is set by default, so there is no limit.

## Layout

```text
.claude-plugin/marketplace.json   the marketplace "rakugaki", which lists the plugin (source ./plugin)
plugin/                           the Claude Code plugin and npm package, and what builds and checks it
  package.json                    the npm manifest, with the scripts and devDependencies of the build and the tests
  README.md                       generated from the root README.md
  .claude-plugin/plugin.json
  skills/rakugaki/SKILL.md
  bin/rakugaki                    starts dist/cli.mjs; on the PATH of Claude's Bash
  dist/                           the output of `bun run build`, committed
  LICENSE
  src/                            the command (Node) and its tests
    web/                          the drawing page (browser) and its tests
  testing/                        what the tests and the scripts share
  scripts/                        the build and the checks of the package
  *.config.ts, tsconfig.json      the build (tsdown, Vite), the tests (Vitest) and the type check
  biome.json, knip.json, license-allowlist.json
scripts/                          the generated docs and the pictures of the README
docs/                             the manual (rakugaki.md, rakugaki.ja.md) and the design (design.md)
media/                            the pictures of the README
package.json, bun.lock            the workspace
```

- `plugin/src/` holds only the code of the command and the page, and the tests next to it: `foo.ts` has `foo.test.ts` (Node), `foo.browser.test.ts` (Chromium), and an end-to-end test is `<name>.e2e.test.ts` or `<name>.e2e-<topic>.test.ts`. Test helpers and fixtures go in `plugin/testing/`, not in `src/`.
- A script of `plugin/scripts/` has its test next to it (`plugin/scripts/foo.test.ts`), which runs with the unit tests.
- What `plugin/` needs is in `plugin/`: the build, the tests and the checks of the package read nothing outside it. The root holds the READMEs, `LICENSE`, the docs and `media/`, the scripts that write them, and the marketplace.
- Claude Code copies `plugin/` into its plugin cache, so the source and the tests go with it (only what Git tracks; see [Distribution](docs/design.md#distribution)). The npm package has only the 9 files that the `files` of `plugin/package.json` let in, which `pack:check` checks.
- Only `README.ja.md` and `docs/rakugaki.ja.md` have a Japanese version; the other docs are in English.

## The command

The manual is [`docs/rakugaki.md`](docs/rakugaki.md) (and `rakugaki.ja.md`), and the design [`docs/design.md`](docs/design.md).

- The source is `plugin/src/`: `cli-bin.ts` (the command, in Node) and `web/` (the drawing page, in the browser). The page uses the drawing library only through its entries, `path2draw` and `path2draw/ui`, from `node_modules` (see [Dependencies](#dependencies)).
- The options and the exit codes are written once, in `plugin/src/options.ts`: `--help` is made from it, and `bun run docs` (`scripts/docs.mjs`) writes the tables of the manuals from it. `plugin/src/options.test.ts` checks that `parseArgs` takes every option of the list, and `bun run docs:check` that the manuals have them. To change an option, change `options.ts` and `args.ts`, then run `bun run docs` at the root.
- The environment variable `RAKUGAKI_LAN_ADDRESS` sets the address in `url=` (see the manual's Troubleshooting).

### The built command

`bun run build` writes `plugin/dist/`: `tsdown` (`plugin/tsdown.config.ts`: `src/cli-bin.ts` into `cli.mjs`), `vite build` (`plugin/vite.config.ts`: the page into `plugin/dist-web/`, which is not committed) and `plugin/scripts/assemble.mjs` (the page as one `index.html`, and the license texts merged into `THIRD-PARTY-LICENSES`). Source maps are not emitted, because they would contain local paths.

Keep `plugin/dist/` committed until the plugin is distributed as an npm package. Commit it with the change of the source that made it. `bun run build:check` (`plugin/scripts/build-check.mjs`) builds again into a temporary folder and compares the file list, bytes, and execute bits with `plugin/dist/`.

`plugin/bin/rakugaki` imports `../dist/cli.mjs` with a dynamic `import()` (why: [Distribution](docs/design.md#distribution)) and is committed with its execute bit. The `bin` of `plugin/package.json` points at it, so `bun link` in the `plugin/` folder of a clone puts `rakugaki` on the `PATH` of a terminal.

### Checks by hand

From `plugin/`, after `bun run build`:

- `node bin/rakugaki --timeout 1` prints `url=` and exits with 124.
- `node scripts/real-check-pc.mjs dist/cli.mjs <plain|open> <label> [desktop|portrait|landscape]` starts the built command, draws with Playwright, presses Done, and runs `png-stats.mjs` on the PNG. `open` puts a fake `open` on `PATH` to exercise `--open`. `portrait` and `landscape` emulate a touch phone and also check that the page does not scroll or zoom while drawing.
- `node scripts/png-stats.mjs <png>...` counts the pixels that are neither the background nor a stroke or its edge (`strayPixels`); if it is not 0, the exit code is 1.
- `node scripts/image-check.mjs <folder>` checks `--background` with screenshots of a made-up page and times two of the largest pictures from Done until the command printed `png=`.
- On a phone, by hand: run `node bin/rakugaki --title "..." -o <folder>`, open the `url=` on the phone, draw, press Done, then run `scripts/png-stats.mjs` on the file in `png=`.

From the root: `node scripts/page-shots.mjs <folder> [en|ja]` takes screenshots of the page in its main states on a desktop and on a touch phone, for comparing before and after a change.

To try the plugin from a tarball, pack it and open a Claude Code session with the extracted directory (from the root):

```sh
pack_dir=$(mktemp -d)
npm pack ./plugin --pack-destination "$pack_dir"
tar -xzf "$pack_dir/rakugaki-0.0.0.tgz" -C "$pack_dir"
claude plugin validate "$pack_dir/package"
claude --plugin-dir "$pack_dir/package"
```

Ask “Let me draw a rough login screen.” Open the URL, draw, and press Done. The same check can be run with `node plugin/scripts/plugin-real-check.mjs "$pack_dir/package"`.

## The plugin

`plugin/` is the plugin: the skill (`skills/rakugaki/SKILL.md`), the built command (`bin/rakugaki`, `dist/`) and `LICENSE`. `.claude-plugin/marketplace.json` at the root (named `rakugaki`) lists it, and Claude Code reads it from `main`. It has no version: Claude Code takes the commit of `main` as its version, and every change reaches the people who installed it (with `autoUpdate`). `plugin.json` and the entry of the marketplace have no `version`, and the plugin has no hook and makes no network calls.

`plugin/` is also the npm package `rakugaki` (`npm pack ./plugin`). Its npm manifest keeps `private: true` until the package is ready to publish. It also carries the `scripts` and `devDependencies` of the build and the tests, which do nothing for the people who install the package; `pack:check` fails on a script that npm would run when the package is packed or installed.

What the skill does: it is used when a look is hard to put into words. It does not ask where the user will draw: it always runs `rakugaki --title "<request>"` (no `--open`) and puts the `url=` in its reply as a bare, tappable URL on its own line, never as a QR code or a screenshot (the user may be on a phone, away from this computer). With no network address the command falls back to `127.0.0.1` and says so; the skill then tells the user that only this computer can open it. It branches on the exit code (3 is "cancelled", 124 is a timeout) and reads `png=`. The command comes with the plugin, so the skill does not check that it is installed, and it never mentions a version.

- `bun run plugin:check` (`plugin/scripts/plugin-check.mjs`) checks that `plugin.json` has no `version`, no `network` and no hooks, that it agrees with `plugin/package.json`, that `plugin/bin/rakugaki` is executable and imports `../dist/cli.mjs`, that `plugin/dist/` has the command and the page, that there is no `hooks/`, and that the skill runs `rakugaki --title` and does not use `npx`, the plugin's folder or a version.
- `claude plugin validate .` and `claude plugin validate plugin` check the marketplace and the plugin.
- `node plugin/scripts/plugin-real-check.mjs [plugin-directory]` runs a nested Claude Code session with "Let me draw a rough login screen". The directory defaults to `plugin/`. Playwright draws and presses Done, then Claude reads the resulting PNG. With no `rakugaki` on your own `PATH`, it also shows that the plugin's `bin/` is on the `PATH` of Claude's Bash.

To try a change of the plugin by hand: `bun run build`, then load it for one session with `claude --plugin-dir plugin` (its `bin/` is on the `PATH` of Claude's Bash there), and ask for "Let me draw a rough login screen".

## The docs

The root holds the READMEs, the manual, the design and the pictures of the README, and the scripts that write them.

- `bun run docs` (`scripts/docs.mjs`) writes the Claude Code settings into `README.md` and `README.ja.md` from the marketplace and the root `package.json`, and the tables of the options and the exit codes into the manuals from `plugin/src/options.ts`. It copies the English README to `plugin/README.md`, with absolute GitHub URLs for relative links and images relative to `plugin/` (the repository is private, so `raw.githubusercontent.com` would show no image).
- `bun run docs:check` checks that those are up to date, that the marketplace has no `version` and its entry's source is `./plugin`, that the READMEs install the plugin from this marketplace, and that the manuals document every option and exit code of `--help`, the limits, and run the command `rakugaki`.
- `node scripts/demo-record.mjs [hero] [phone] [social]` (no argument: all three) records the pictures of the README into `media/` from the built command and the real page. It draws the sketch in `scripts/demo-sketch.mjs`. `hero` writes `media/demo.gif`: the command `rakugaki --title "..."`, the page opened on this computer, and the PNG that comes back; the left pane shows the command's real output, with the token hidden. It needs `ffmpeg`, and runs the command in a temporary folder that the picture shows as `~/project`, so no user name shows. `phone` writes `media/phone.png`: the URL on the page of this computer, and the page on a phone-sized touch screen. Both set `RAKUGAKI_LAN_ADDRESS=192.168.0.12`, so no real address shows (the browser maps that host to `127.0.0.1`), and show an example token. `social` writes `media/social-preview.png`.

## Dependencies

All the packages are devDependencies: the command has no runtime dependency, and the page bundles what it uses. The build and the tests use those of `plugin/package.json`; the root has only Biome (for its own scripts) and Playwright (for `scripts/demo-record.mjs` and `scripts/page-shots.mjs`), at the same versions.

- `path2draw` is pinned to one version. To take a new release, change the version in `plugin/package.json`, run `bun install`, `bun run build`, `bun run check` and `bun run check:browser`, and commit `bun.lock` and `plugin/dist/` with it. The page of the command can look different after that, as path2draw changes.
- The others build, test and check: `tsdown`, Vite, Vitest and `@vitest/browser-playwright`, Playwright, TypeScript, `@types/node`, Biome and knip.

[knip](https://knip.dev) fails on a devDependency that no file of `plugin/` uses. `bun run licenses:check` (`plugin/scripts/check-licenses.mjs`) checks that the license of every installed package that `plugin/package.json` brings in, directly or not, is on `plugin/license-allowlist.json`, or is one of its exceptions, each with a reason. The builds check what they bundle (`plugin/scripts/bundle-licenses.mjs`, a plugin of tsdown and Vite): a license the allowlist does not allow fails the build, and the full text of each bundled license goes into `plugin/dist/THIRD-PARTY-LICENSES`.
