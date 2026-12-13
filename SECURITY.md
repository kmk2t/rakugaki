# Security Policy

## Supported versions

rakugaki is at 0.x. Only the latest release on npm and the latest commit on `main` (which the Claude Code plugin installs) get security fixes.

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Report it privately with GitHub's [Private vulnerability reporting](https://github.com/kmk2t/rakugaki/security/advisories/new): open the **Security** tab of this repository and choose **Report a vulnerability**.

Please include:

- The version you use: the version of the npm package, or the commit of the plugin (`/plugin` in Claude Code shows it for rakugaki, as the plugin has no version number).
- A minimal way to reproduce the problem.
- What you expected to happen and what happened instead, along with the impact you expect.

This is a small project, so reports are answered on a best-effort basis. You will get a reply as soon as the maintainer can read it, and the fix and disclosure timeline are agreed with you in that advisory.

## Design expectations for `rakugaki`

The security boundaries of the command `rakugaki` (built from `plugin/src/`) are described in the [Safety section of its manual](docs/rakugaki.md#safety): it listens on the local network (on `127.0.0.1` only when there is no network address), every request requires a random token (including `GET /image`), it accepts one drawing and then exits, and it makes no external connections. The plugin makes no network calls either: the command comes built inside it. Behavior that differs from that description is a bug worth reporting.

Things that are not vulnerabilities by themselves:

- Anyone on your network who knows the URL can open the page, and see the `--background` picture, until the drawing is sent. The command listens on the local network so that one URL works on a phone and on a computer, and prints a warning at every start; its README advises against using it on shared or public networks.
- Drawings are left in the folder the command runs in (or in the `-o` folder) until you delete them.
