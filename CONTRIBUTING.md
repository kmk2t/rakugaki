# Contributing

Issues are welcome. **Pull requests from outside contributors are not accepted**: rakugaki is maintained by one person, and the repository lets only collaborators open pull requests, so the "New pull request" button will not work for you. This keeps the review load and spam at zero; it is not a judgement on any change. You are welcome to fork the repository and change it for your own use under the [MIT license](LICENSE).

- For a bug, open an issue with the smallest way to show it: the command you ran, what it printed, the browser and its version, and the version of rakugaki (the npm version, or the commit that `/plugin` shows for the plugin).
- For an idea (a new option, a change of the page or of the skill), open an issue that says what you want to do and why.
- For a security problem, do not open an issue: see [SECURITY.md](SECURITY.md).

The rest of this page is how the repository is built, checked and released.

## Development

You need Node 24 or newer and Bun (the version is pinned in `package.json`). The built command runs on Node 22 or newer.

```sh
bun install --frozen-lockfile
bun run build
bun run check
bun run check:browser
```

The repository is a Bun workspace with one package, `plugin/`. `bun install` at the root installs both, with one `bun.lock`. The root only writes and checks the docs and calls the scripts of `plugin/`; the build and the tests are in `plugin/`, and run there alone too (`cd plugin && bun run check`).

- `bun run check` at the root runs `bun run check` in `plugin/`, then `lint` (Biome on the root's own files), `docs:check` (see [The docs](#the-docs)) and `release:check` (see [Releasing](#releasing)).
- `bun run check` in `plugin/` runs `build` (see [The built command](#the-built-command)), `lint` (Biome and knip), `typecheck` (`tsc`), `test` (unit tests in Node), `plugin:check` (see [The plugin](#the-plugin)), `pack:check` (the npm metadata, and the files and the `package.json` of the tarball that is published), and `licenses:check` (see [Dependencies](#dependencies)).
- `bun run check:browser` (at the root or in `plugin/`) builds, then runs the browser tests (`plugin/src/web/*.browser.test.ts`, in Chromium) and the end-to-end tests (`*.e2e*.test.ts`). These exercise the built command in Chromium and run it offline with `npx` from the tarball that is published. Install the browser once with `bunx playwright install chromium`.
- Set `PW_TEST_CONNECT_WS_ENDPOINT` to the address of a Playwright browser server that is already running (in a sandbox that cannot start a browser, for example), and the browser tests use that browser instead of starting one.

CI on a pull request (`.github/workflows/ci.yml`, the job `ci`, the required check of `main`) runs `bun run check`, so make it pass on your machine first (an update of Dependabot of the dependencies only runs less: [Dependencies](#dependencies)). A pull request does not run the browser tests, and you need not run them (`bun run check:browser`) before you open one, unless you changed the page or the command. They run in the full CI, which the Release workflow runs before it makes a tag ([Releasing](#releasing)); what fails there is fixed before the release. Nothing runs on a push to `main`, and CI is not run by hand.

### The time of the browser tests

On CI the browser tests have a time budget that grows with the number of tests, so that a new test does not need a new limit and a slower test fails the run (`plugin/testing/e2e-limit-reporter.mjs`; locally there is no limit):

- **The budget of a run** is `E2E_BUDGET_FIXED_SECONDS + E2E_BUDGET_SECONDS_PER_TEST × the tests that run` (skipped tests do not count). At the budget the run fails and lists the files that did not finish; at the end of a run the log and the job summary show the time, the budget and the slowest tests and files.
- **One test** may take `E2E_TEST_LIMIT_SECONDS` and **one file** `E2E_FILE_LIMIT_SECONDS`; a test or a file over its limit fails the run, by name.

The numbers are in `.github/workflows/ci.yml` (the job `browser`), about twice what the slower of two CI runs measured (2026-12: 35 tests in 33.7 s, the slowest test 3.8 s, the slowest file 17.6 s), so that a slow runner passes and a test that became twice as slow does not:

|                              | fixed | per test | one test | one file |
| ---------------------------- | ----- | -------- | -------- | -------- |
| browser and end-to-end tests | 10 s  | 1.6 s    | 8 s      | 36 s     |

The step also has a `timeout-minutes`, about twice the budget, in case the reporter cannot stop the run. When tests become faster, measure again and lower the numbers.

When a test is over a limit, make it faster (wait for the result rather than for a time, finish an animation instead of waiting for it) before you raise a number, and write in the pull request why it has to be slower. Do not skip a test or take it out of CI because it is slow.

The job gets Playwright's browser and the system packages it needs from a cache (`.github/actions/setup-playwright`): 6 s, where installing them took 29 s. Its key has the version of the runner's image, the version of Playwright, the browser and the hash of `action.yml`, so a new image, a new Playwright or a change to the action makes it again. There is nothing to clear by hand.

## Layout

```text
.claude-plugin/marketplace.json   the marketplace "rakugaki", which lists the plugin (the npm package, at a version)
plugin/                           the Claude Code plugin and npm package, and what builds and checks it
  package.json                    the npm manifest, with the scripts and devDependencies of the build and the tests
  README.md                       generated from the root README.md
  .claude-plugin/plugin.json
  skills/rakugaki/SKILL.md
  bin/rakugaki                    starts dist/cli.mjs; on the PATH of Claude's Bash
  dist/                           the output of `bun run build`; not committed, it goes into the npm package
  LICENSE
  src/                            the command (Node) and its tests
    web/                          the drawing page (browser) and its tests
  testing/                        what the tests and the scripts share
  scripts/                        the build and the checks of the package
  *.config.ts, tsconfig.json      the build (tsdown, Vite), the tests (Vitest) and the type check
  biome.json, knip.json, license-allowlist.json
scripts/                          the generated docs, the pictures of the README and the checks of the release
docs/                             the manual (rakugaki.md, rakugaki.ja.md)
media/                            the pictures of the README
CHANGELOG.md                      what changed in each version
.github/                          CI, Release and Publish (workflows/), and what their jobs share (actions/)
package.json, bun.lock            the workspace
```

- `plugin/src/` holds only the code of the command and the page, and the tests next to it: `foo.ts` has `foo.test.ts` (Node), `foo.browser.test.ts` (Chromium), and an end-to-end test is `<name>.e2e.test.ts` or `<name>.e2e-<topic>.test.ts`. Test helpers and fixtures go in `plugin/testing/`, not in `src/`.
- A script of `plugin/scripts/` has its test next to it (`plugin/scripts/foo.test.ts`), which runs with the unit tests.
- What `plugin/` needs is in `plugin/`: the build, the tests and the checks of the package read nothing outside it. The root holds the READMEs, `LICENSE`, `CHANGELOG.md`, the docs and `media/`, the scripts that write them, the marketplace, and the workflows with the script that checks them.
- The npm package has only the 9 files that the `files` of `plugin/package.json` let in, which `pack:check` checks. Claude Code installs the plugin from that package, so the source and the tests do not reach the people who install it.
- Only `README.ja.md` and `docs/rakugaki.ja.md` have a Japanese version; the other docs are in English.

## The command

The manual is [`docs/rakugaki.md`](docs/rakugaki.md) (and `rakugaki.ja.md`): the options, the output, the exit codes and what keeps the page safe.

- The source is `plugin/src/`: `cli-bin.ts` (the command, in Node) and `web/` (the drawing page, in the browser). The page uses the drawing library only through its entries, `path2draw`, `path2draw/ui` and `path2draw/agent`, from `node_modules` (see [Dependencies](#dependencies)).
- The options and the exit codes are written once, in `plugin/src/options.ts`: `--help` is made from it, and `bun run docs` (`scripts/docs.mjs`) writes the tables of the manuals from it. `plugin/src/options.test.ts` checks that `parseArgs` takes every option of the list, and `bun run docs:check` that the manuals have them. To change an option, change `options.ts` and `args.ts`, then run `bun run docs` at the root.
- The environment variable `RAKUGAKI_LAN_ADDRESS` sets the address in `url=` (see the manual's Troubleshooting).

### The built command

`bun run build` writes `plugin/dist/`: `tsdown` (`plugin/tsdown.config.ts`: `src/cli-bin.ts` into `cli.mjs`), `vite build` (`plugin/vite.config.ts`: the page into `plugin/dist-web/`, which is not committed) and `plugin/scripts/assemble.mjs` (the page as one `index.html`, and the license texts merged into `THIRD-PARTY-LICENSES`). Source maps are not emitted, because they would contain local paths.

`plugin/dist/` is not committed: the people who use rakugaki get it in the npm package, which Publish builds from the tag. `bun run check` and `bun run check:browser` build first, because the checks of the plugin and of the tarball, and the end-to-end tests, use the built command; so do the scripts below.

`plugin/bin/rakugaki` has no extension and imports `../dist/cli.mjs` with a dynamic `import()`, which works whether Node reads the file as CommonJS or as an ES module; Node resolves the relative path from the real place of the file, also through a symlink such as the one `bun link` makes. It is committed with its execute bit. The `bin` of `plugin/package.json` points at it, so `bun link` in the `plugin/` folder of a clone puts `rakugaki` on the `PATH` of a terminal.

### Checks by hand

From `plugin/`, after `bun run build`:

- `node bin/rakugaki --timeout 1` prints `url=` and exits with 124.
- `node scripts/real-check-pc.mjs dist/cli.mjs <plain|open> <label> [desktop|portrait|landscape]` starts the built command, draws with Playwright, presses Done, and runs `png-stats.mjs` on the PNG. `open` puts a fake `open` on `PATH` to exercise `--open`. `portrait` and `landscape` emulate a touch phone and also check that the page does not scroll or zoom while drawing.
- `node scripts/png-stats.mjs <png>...` counts the pixels that are neither the background nor a stroke or its edge (`strayPixels`); if it is not 0, the exit code is 1.
- `node scripts/image-check.mjs <folder>` checks `--background` with screenshots of a made-up page and times two of the largest pictures from Done until the command printed `png=`.
- On a phone, by hand: run `node bin/rakugaki --title "..." -o <folder>`, open the `url=` on the phone, draw, press Done, then run `scripts/png-stats.mjs` on the file in `png=`.

From the root: `node scripts/page-shots.mjs <folder> [en|ja]` takes screenshots of the page in its main states on a desktop and on a touch phone, for comparing before and after a change.

To try the plugin from the tarball that is published, pack it and open a Claude Code session with the extracted directory (from the root):

```sh
pack_dir=$(mktemp -d)
node plugin/scripts/pack-publish.mjs "$pack_dir"
tar -xzf "$pack_dir/rakugaki-0.0.0.tgz" -C "$pack_dir"
claude plugin validate "$pack_dir/package"
claude --plugin-dir "$pack_dir/package"
```

Ask “Let me draw a rough login screen.” Open the URL, draw, and press Done. The same check can be run with `node plugin/scripts/plugin-real-check.mjs "$pack_dir/package"`.

## The plugin

`plugin/` is the plugin: the skill (`skills/rakugaki/SKILL.md`), the built command (`bin/rakugaki`, `dist/`) and `LICENSE`. `.claude-plugin/marketplace.json` at the root (named `rakugaki`) lists it, and Claude Code reads the marketplace from `main`. The entry points at the npm package, not at the folder: `"source": { "source": "npm", "package": "rakugaki", "version": "X.Y.Z" }` and `"version": "X.Y.Z"`. Claude Code fetches that version of the package (it runs no install script and installs no dependency; the package has none), and the root of the package is the plugin. The `version` of the entry is what Claude Code shows and how it finds an update: with no version in the entry or in `plugin.json`, a plugin from npm is `unknown`, and Claude Code cannot tell one release from the next. So a release reaches the people who installed the plugin (with `autoUpdate`) when the entry names it ([Releasing](#releasing)), and both versions of the entry are the same, a version that is on npm. `plugin.json` has no `version` (it would win over the entry's), and the plugin has no hook and makes no network calls.

`plugin/` is also the npm package `rakugaki`. Its `package.json` keeps `private: true` and the version `0.0.0`, and carries the `scripts` and `devDependencies` of the build and the tests, which do nothing for the people who install the package. `plugin/scripts/pack-publish.mjs` packs the tarball that is published, with a `package.json` that has none of these ([Releasing](#releasing)); `pack:check` packs with it and checks the result, and fails on a script that npm would run when the package is packed or installed.

What the skill does: it is used when a look is hard to put into words. It does not ask where the user will draw: it always runs `rakugaki --title "<request>"` (no `--open`) and puts the `url=` in its reply as a bare, tappable URL on its own line, never as a QR code or a screenshot (the user may be on a phone, away from this computer). With no network address the command falls back to `127.0.0.1` and says so; the skill then tells the user that only this computer can open it. It branches on the exit code (3 is "cancelled", 124 is a timeout) and reads `png=`. The command comes with the plugin, so the skill does not check that it is installed, and it never mentions a version.

- `bun run plugin:check` (`plugin/scripts/plugin-check.mjs`) checks that `plugin.json` has no `version` (the marketplace names it), no `network` and no hooks, that it agrees with `plugin/package.json`, that `plugin/bin/rakugaki` is executable and imports `../dist/cli.mjs`, that `plugin/dist/` has the command and the page, that there is no `hooks/`, and that the skill runs `rakugaki --title` and does not use `npx`, the plugin's folder or a version.
- `claude plugin validate .` and `claude plugin validate plugin` check the marketplace and the plugin (the folder, after `bun run build`).
- `node plugin/scripts/plugin-real-check.mjs [plugin-directory]` runs a nested Claude Code session with "Let me draw a rough login screen". The directory defaults to `plugin/`. Playwright draws and presses Done, then Claude reads the resulting PNG. With no `rakugaki` on your own `PATH`, it also shows that the plugin's `bin/` is on the `PATH` of Claude's Bash.

To try a change of the plugin by hand: `bun run build`, then load it for one session with `claude --plugin-dir plugin` (its `bin/` is on the `PATH` of Claude's Bash there), and ask for "Let me draw a rough login screen".

## The docs

The root holds the READMEs, the manual and the pictures of the README, and the scripts that write them.

- `bun run docs` (`scripts/docs.mjs`) writes the Claude Code settings into `README.md` and `README.ja.md` from the marketplace and the root `package.json`, and the tables of the options and the exit codes into the manuals from `plugin/src/options.ts`. It copies the English README to `plugin/README.md`, with absolute URLs for relative links (GitHub) and images (`raw.githubusercontent.com`): it is the README of the npm package, so it is read on npmjs.com too.
- `bun run docs:check` checks that those are up to date, that the entry of the marketplace is the npm package `rakugaki` at one version, the same in its `source` and its `version`, and one that `CHANGELOG.md` has, that the READMEs install the plugin from this marketplace, and that the manuals document every option and exit code of `--help`, the limits, and run the command `rakugaki`.
- `node scripts/demo-record.mjs [hero] [phone] [social]` (no argument: all three) records the pictures of the README into `media/` from the built command and the real page. It draws the sketch in `scripts/demo-sketch.mjs`. `hero` writes `media/demo.gif`: the command `rakugaki --title "..."`, the page opened on this computer, and the PNG that comes back; the left pane shows the command's real output, with the token hidden. It needs `ffmpeg`, and runs the command in a temporary folder that the picture shows as `~/project`, so no user name shows. `phone` writes `media/phone.png`: the URL on the page of this computer, and the page on a phone-sized touch screen. Both set `RAKUGAKI_LAN_ADDRESS=192.168.0.12`, so no real address shows (the browser maps that host to `127.0.0.1`), and show an example token. `social` writes `media/social-preview.png`.

## Dependencies

All the packages are devDependencies: the command has no runtime dependency, and the page bundles what it uses. The build and the tests use those of `plugin/package.json`; the root has only Biome (for its own scripts) and Playwright (for `scripts/demo-record.mjs` and `scripts/page-shots.mjs`), at the same versions.

- `path2draw` is pinned to one version. To take a new release, change the version in `plugin/package.json`, run `bun install`, `bun run check` and `bun run check:browser`, and commit `bun.lock` with it. The page of the command can look different after that, as path2draw changes.
- The CLI takes only what `validateSvg` (`plugin/src/svg.ts`) allows, so `HANDLED` and `HANDLED_TEXT` (`plugin/src/web/options.ts`) name every field a shape of path2draw can have. If an update of path2draw fails the type check or `options.test.ts`, read `### Drawings can contain more` in the CHANGELOG of path2draw, decide whether to take the new field (the CLI must accept what path2draw writes for it) or to switch it off with an option of the page, and update the lists.
- The others build, test and check: `tsdown`, Vite, Vitest and `@vitest/browser-playwright`, Playwright, TypeScript, `@types/node`, Biome and knip.

Dependabot opens pull requests for new versions once a week (`.github/dependabot.yml`: the npm packages and the GitHub Actions, 7 days after a version is published, one pull request for the patch and minor updates and one for the major ones), and `.github/workflows/dependabot-auto-merge.yml` merges each once the required check `ci` passes. For an update that changes only the `package.json` files and `bun.lock`, `ci` runs only `check:deps` (`licenses:check`, `typecheck` and the test of the seam with path2draw, `plugin/src/web/options.test.ts`); any other pull request runs all of `bun run check`. So an update can still break `main` elsewhere: the next pull request or Release finds it (Release runs every check and the browser tests before it makes a tag, so a broken build is not published). Find the update in `git log` since the latest tag, and fix the code for it or pin the dependency back in a pull request.

[knip](https://knip.dev) fails on a devDependency that no file of `plugin/` uses. `bun run licenses:check` (`plugin/scripts/check-licenses.mjs`) checks that the license of every installed package that `plugin/package.json` brings in, directly or not, is on `plugin/license-allowlist.json`, or is one of its exceptions, each with a reason. The builds check what they bundle (`plugin/scripts/bundle-licenses.mjs`, a plugin of tsdown and Vite): a license the allowlist does not allow fails the build, and the full text of each bundled license goes into `plugin/dist/THIRD-PARTY-LICENSES`.

## Releasing

For maintainers. A release is started by hand with the Release workflow (`.github/workflows/release.yml`); do not push tags yourself. Release runs the full CI (`ci.yml` with `full: true`: `bun run check` and the browser tests), raises the latest tag `vX.Y.Z` by the bump that the maintainer picks (`patch`, the default, `minor` or `major`; with no tag yet, the tag is `v0.0.1`), makes that tag on the commit, and starts the Publish workflow (`.github/workflows/publish.yml`) on the tag. Publish runs `bun run check`, writes the version of the tag into `plugin/package.json` (`npm version X.Y.Z --no-git-tag-version --workspace plugin --no-workspaces-update`, from the root of the repository), builds, packs the tarball with `plugin/scripts/pack-publish.mjs` (`npm pack`, then the `package.json` without what only the repository uses: `private`, `scripts`, `devDependencies` and `devEngines`), publishes that tarball to npm with npm's trusted publishing (an OIDC token of the workflow, no npm token; npm adds the provenance), and makes a GitHub Release named `vX.Y.Z` with `rakugaki-X.Y.Z.tgz` attached. Nothing is committed: `plugin/package.json` keeps `"version": "0.0.0"` and `"private": true` in the repository (`bun run check` fails on anything else), so `npm publish` in a clone publishes nothing.

`bun run release:check` (`scripts/check-release.mjs`, a part of `bun run check`) checks the shape of the three workflows: what starts them, the permissions of each job, that every action is pinned to a commit, and the step that picks the next tag (run with a made-up list of tags).

1. In `CHANGELOG.md`, rename "Unreleased" to `## [X.Y.Z] - <date>` with the version to release and add an empty "Unreleased" above it. The text of that section becomes the description of the Release; without one, the Release has notes generated by GitHub.
2. Merge that change, then release `main` with the bump: `gh workflow run release.yml --ref main -f bump=<patch|minor|major>`. A real release runs only on `main`. A dry run (`-f dry_run=true`, on any branch) shows the next tag, but it runs the full CI; keep it for a failure that shows up on CI alone.
3. When the version is on npm (`npm view rakugaki@X.Y.Z version`), give it to the people who installed the plugin: in `.claude-plugin/marketplace.json`, set the `version` of the entry and the `version` of its `source` to `X.Y.Z`, and merge that. Not before: an entry that names a version npm does not have cannot be installed. `bun run docs:check` fails when the two differ or when `CHANGELOG.md` does not have the version.

If Release fails, nothing was made: fix the cause and run it again. If it says that the commit has a tag already, that commit was released; run Publish on that tag instead (below).

If Publish fails, do not move or delete the tag. Re-run the failed jobs of that run, or start Publish on the tag again: `gh workflow run publish.yml --ref vX.Y.Z`. When the cause is in the code of that commit, fix it on `main` and release the next version. A version that is on npm already is not published again: Publish then only makes the Release.

Publish keeps no npm token. npm trusts the workflow `publish.yml` of `kmk2t/rakugaki` (on npmjs.com, the package's Settings → Trusted publishing; `npm trust list rakugaki` shows it). If `npm publish` fails with `ENEEDAUTH` or 404, check that setting and that the job has `id-token: write`.

The first version is the exception: npm lets a package trust a workflow only once the package exists. Its Publish run fails at the step that publishes, and keeps the tarball as the artifact `tarball`. Download it (`gh run download <run id> --name tarball`), publish it by hand (`npm publish ./rakugaki-X.Y.Z.tgz --provenance=false`, after a look with `--dry-run`), let npm trust the workflow (`npm trust github rakugaki --file publish.yml --repo kmk2t/rakugaki --allow-publish`), and start Publish on the tag again: it finds the version on npm and only makes the Release. That first version has no provenance; every later one is published by the workflow.

After a release, check from an empty folder that `npx rakugaki@X.Y.Z --help` prints the help, and run `npm audit signatures` after `npm install rakugaki@X.Y.Z` there.

By contributing, you agree that your contribution is licensed under the [MIT License](LICENSE).
