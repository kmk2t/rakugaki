# Security Policy

## Supported versions

rakugaki has no version numbers: the plugin and the command are the commit of `main`. Only the latest commit on `main` gets security fixes.

## Reporting a vulnerability

Please do not report a security problem in a public place.

Report it privately to the maintainer. When the repository offers GitHub's [Private vulnerability reporting](https://github.com/kmk2t/rakugaki/security/advisories/new) (the **Security** tab, **Report a vulnerability**), use it.

Please include:

- The commit of the plugin you use: the version that `/plugin` shows for rakugaki (Claude Code shows the commit there, as the plugin has no version number).
- A minimal way to reproduce the problem.
- What you expected to happen and what happened instead, along with the impact you expect.

This is a small project, so reports are answered on a best-effort basis. You will get a reply as soon as the maintainer can read it, and the fix and disclosure timeline are agreed with you.

## Design expectations for `rakugaki`

The security boundaries of the command `rakugaki` (built from `plugin/src/`) are described in the [Safety section of its manual](docs/rakugaki.md#safety): it listens on the local network (on `127.0.0.1` only when there is no network address), every request requires a random token (including `GET /image`), it accepts one drawing and then exits, and it makes no external connections. The plugin makes no network calls either: the command comes built inside it. Behavior that differs from that description is a bug worth reporting.

Things that are not vulnerabilities by themselves:

- Anyone on your network who knows the URL can open the page, and see the `--background` picture, until the drawing is sent. The command listens on the local network so that one URL works on a phone and on a computer, and prints a warning at every start; its README advises against using it on shared or public networks.
- Drawings are left in the folder the command runs in (or in the `-o` folder) until you delete them.
