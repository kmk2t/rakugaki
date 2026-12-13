import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { VERSION_UNTIL_A_RELEASE_TAG } from "../plugin/scripts/pack-publish.mjs";

const WORKFLOWS = ".github/workflows";
const LOCAL_ACTIONS = ["./.github/actions/setup-bun", "./.github/actions/setup-playwright"];
const SHA = "a".repeat(40);
const NEXT_TAG_CASES = [
  { what: "starts at v0.0.1 when there is no tag", tags: [], output: "tag=v0.0.1\nexisting=\n" },
  {
    what: "takes the next patch of the latest tag, by version and not by name",
    tags: ["1 v0.0.2", "2 v0.0.9", "3 v0.0.10", "4 v0.0.4"],
    output: "tag=v0.0.11\nexisting=\n",
  },
  {
    what: "takes minor when it is asked for",
    tags: ["1 v0.0.9"],
    bump: "minor",
    output: "tag=v0.1.0\nexisting=\n",
  },
  {
    what: "takes major when it is asked for",
    tags: ["1 v0.0.9"],
    bump: "major",
    output: "tag=v1.0.0\nexisting=\n",
  },
  {
    what: "names the tag this commit has already",
    tags: ["1 v0.0.9", `${SHA} v0.0.10`],
    output: "tag=v0.0.11\nexisting=v0.0.10\n",
  },
  {
    what: "refuses a bump that is not patch, minor or major",
    tags: ["1 v0.0.9"],
    bump: "v9.9.9",
    status: 1,
  },
];

function job(workflow, name) {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  if (start === -1) return "";
  const next = workflow.slice(start + 1).search(/\n {2}[\w-]+:\n/);
  return workflow.slice(start, next === -1 ? undefined : start + 1 + next);
}

const triggers = (workflow) => workflow.split("\npermissions:")[0].split("\non:\n")[1] ?? "";
const count = (text, re) => text.match(re)?.length ?? 0;

const LEVELS = { none: 0, read: 1, write: 2 };

function permissionBlocks(text, indent) {
  const head = " ".repeat(indent);
  const line = String.raw`${head}  [\w-]+: \w+\n`;
  const blocks = [];
  for (const m of text.matchAll(
    new RegExp(String.raw`\n${head}permissions:(?: \{\})?\n((?:${line})*)`, "g"),
  )) {
    blocks.push(
      [...m[1].matchAll(/([\w-]+): (\w+)/g)].map(([, name, level]) => [name, LEVELS[level] ?? 0]),
    );
  }
  return blocks;
}

function permissionsCiAsksAndReleaseDoesNotGive(release, ci) {
  const caller = job(release, "ci");
  const given = new Map(
    permissionBlocks(caller, 4)[0] ?? permissionBlocks(release.split("\njobs:\n")[0], 0)[0] ?? [],
  );
  const asked = [
    ...permissionBlocks(ci.split("\njobs:\n")[0], 0),
    ...permissionBlocks(ci.split("\njobs:\n")[1] ?? "", 4),
  ].flat();
  const missing = new Set();
  for (const [name, level] of asked) {
    if (level > (given.get(name) ?? 0)) {
      missing.add(`${name}: ${level === LEVELS.write ? "write" : "read"}`);
    }
  }
  return [...missing];
}

function nextTagStep(release) {
  const tag = job(release, "tag");
  const start = tag.indexOf("- name: Pick the next tag");
  if (start === -1) return "";
  const body = tag.slice(start).split("\n        run: |\n")[1] ?? "";
  return body.split("\n      - name:")[0].replace(/^ {10}/gm, "");
}

function pickNextTag(step, tags, bump = "patch") {
  const dir = mkdtempSync(join(tmpdir(), "next-tag-"));
  try {
    mkdirSync(join(dir, "bin"));
    writeFileSync(
      join(dir, "bin/gh"),
      `#!/bin/sh\nprintf '%s\\n' ${tags.map((t) => `'${t}'`).join(" ")}\n`,
    );
    chmodSync(join(dir, "bin/gh"), 0o755);
    writeFileSync(join(dir, "step.sh"), step);
    const run = spawnSync("bash", [join(dir, "step.sh")], {
      encoding: "utf8",
      env: {
        PATH: `${join(dir, "bin")}:${process.env.PATH}`,
        BUMP: bump,
        DRY_RUN: "true",
        GITHUB_SHA: SHA,
        GITHUB_REPOSITORY: "kmk2t/rakugaki",
        GITHUB_OUTPUT: join(dir, "output"),
        GITHUB_STEP_SUMMARY: join(dir, "summary"),
        RUNNER_TEMP: dir,
      },
    });
    const stoppedBeforeWriting = !existsSync(join(dir, "output"));
    const output = stoppedBeforeWriting ? "" : readFileSync(join(dir, "output"), "utf8");
    return { status: run.status, stderr: run.stderr, output };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function checkReleaseWorkflow({ release, ci }, problems) {
  const need = (ok, what) => {
    if (!ok) problems.push(`release.yml: ${what}`);
  };
  const on = triggers(release);
  need(
    /^ {2}workflow_dispatch:\n/.test(on) &&
      !/^ {2}(push|pull_request|schedule|workflow_run):/m.test(on),
    "is not started by hand only (workflow_dispatch)",
  );
  need(
    /bump:\n(.*\n)*? {8}options: \[patch, minor, major\]\n {8}default: patch\n/.test(release),
    "bump is not patch, minor or major with patch by default",
  );
  need(
    /dry_run:\n(.*\n)*? {8}type: boolean\n {8}default: false\n/.test(release),
    "dry_run is not a boolean, false by default",
  );

  for (const name of ["guard", "ci", "tag"]) need(job(release, name) !== "", `has no job ${name}`);
  need(
    job(release, "ci").includes("uses: ./.github/workflows/ci.yml"),
    "the job ci does not run ci.yml",
  );
  need(
    /with:\n {6}full: true\n/.test(job(release, "ci")),
    "the job ci does not run the browser tests of CI (full: true)",
  );
  need(
    job(release, "guard").includes("github.ref != 'refs/heads/main' && !inputs.dry_run"),
    "the job guard does not stop a real release that is not from main",
  );
  need(job(release, "ci").includes("needs: guard"), "the job ci does not need guard");
  need(job(release, "tag").includes("needs: ci"), "the job tag does not need ci");

  const ciOn = triggers(ci);
  need(/^ {2}workflow_call:$/m.test(ciOn), "ci.yml cannot be called (workflow_call)");
  need(
    !/^ {2}(push|workflow_dispatch|schedule):/m.test(ciOn),
    "ci.yml runs on a push or by hand: it runs on a pull request and from Release only",
  );
  need(
    /\n {4}if: \$\{\{ inputs\.full \}\}\n/.test(job(ci, "browser")),
    "the job browser of ci.yml does not run only with full",
  );
  need(job(ci, "ci") !== "", "ci.yml has no job ci, the required check of main");
  for (const permission of permissionsCiAsksAndReleaseDoesNotGive(release, ci)) {
    need(
      false,
      `the job ci does not give ${permission}, which ci.yml asks for: Release would not start`,
    );
  }
  const ciSteps = job(ci, "ci");
  need(
    ciSteps.indexOf("- name: Find what the pull request changes") !== -1 &&
      ciSteps.indexOf("- name: Find what the pull request changes") <
        ciSteps.indexOf("uses: actions/checkout@"),
    "the job ci of ci.yml does not find what the pull request changes before it checks the code out",
  );
  need(
    ciSteps.includes(
      "      - if: steps.changes.outputs.checks != 'all'\n        run: bun run --cwd plugin licenses:check\n",
    ),
    "the job ci of ci.yml does not check the licenses on an update of the dependencies only",
  );
  need(
    ciSteps.includes(
      "      - if: steps.changes.outputs.checks == 'all'\n        run: bun run check\n",
    ),
    "the job ci of ci.yml does not run bun run check on every other pull request",
  );
  need(
    !/\n {4}if: /.test(ciSteps),
    "the job ci of ci.yml can be skipped: a skipped required check counts as passed",
  );
  need(
    !/: write/.test(ci),
    "ci.yml asks for a write permission, which the job ci of release.yml does not give",
  );

  const tag = job(release, "tag");
  const make = tag.indexOf("- name: Make the tag, and start Publish on it");
  const makeStep = make === -1 ? "" : tag.slice(make);
  need(make !== -1, 'the job tag has no step "Make the tag, and start Publish on it"');
  need(
    /^- name: .*\n {8}if: \$\{\{ !inputs\.dry_run \}\}\n/.test(makeStep),
    "the tag is made in a dry run too",
  );
  need(
    makeStep.includes('-f "ref=refs/tags/$TAG" -f "sha=$GITHUB_SHA"'),
    "the tag is not made on this commit",
  );
  need(
    makeStep.includes('gh workflow run publish.yml --repo "$GITHUB_REPOSITORY" --ref "$TAG"'),
    "Publish is not started on the tag",
  );

  need(!/: write/.test(release.split("\njobs:\n")[0]), "gives write permissions to every job");
  need(count(release, /: write/g) === 2, "has write permissions other than those of the job tag");
  need(
    /permissions:\n {6}contents: write\n {6}actions: write\n/.test(tag),
    "the job tag cannot write the tag (contents) and start Publish (actions)",
  );

  const step = nextTagStep(release);
  need(step !== "", 'the job tag has no step "Pick the next tag"');
  if (step === "") return;
  for (const { what, tags, bump, output, status = 0 } of NEXT_TAG_CASES) {
    const run = pickNextTag(step, tags, bump);
    if (run.status !== status || (output !== undefined && run.output !== output)) {
      need(
        false,
        `the step "Pick the next tag" no longer ${what}: exit ${run.status}, ${JSON.stringify(run.output)} ${run.stderr.trim()}`,
      );
    }
  }
}

function checkPublishWorkflow({ publish }, problems) {
  const need = (ok, what) => {
    if (!ok) problems.push(`publish.yml: ${what}`);
  };
  const steps = job(publish, "publish");
  const release = job(publish, "release");
  need(
    triggers(publish) === "  workflow_dispatch:\n",
    "is started by something other than release.yml",
  );
  need(
    steps.includes("if: startsWith(github.ref, 'refs/tags/v')"),
    "the job publish runs on something other than a tag",
  );
  need(/needs: publish/.test(release), "the job release does not need publish");

  need(count(publish, /contents: write/g) === 1, "contents: write is given more than once");
  need(
    release.includes("contents: write"),
    "the job release cannot make the Release (contents: write)",
  );
  need(!release.includes("id-token:"), "the job release has an id-token permission");
  need(
    steps.includes("id-token: write"),
    "the job publish cannot publish with npm's trusted publishing (id-token: write)",
  );
  need(count(publish, /id-token: write/g) === 1, "id-token: write is given more than once");
  need(!publish.includes("packages:"), "has a packages permission (GitHub Packages)");
  need(
    !/NODE_AUTH_TOKEN|NPM_TOKEN/.test(publish),
    "publishes with a token, not with npm's trusted publishing",
  );
  need(!/: write/.test(publish.split("\njobs:\n")[0]), "gives write permissions to every job");

  need(steps.includes("upload-artifact"), "the job publish does not keep the tarball");
  need(
    steps.includes('node plugin/scripts/pack-publish.mjs "$RUNNER_TEMP/tarball"') &&
      !/npm pack/.test(steps),
    "the job publish packs the tarball with something other than plugin/scripts/pack-publish.mjs",
  );
  need(
    steps.includes('npm publish "$RUNNER_TEMP/tarball/rakugaki-$VERSION.tgz"') &&
      !/npm publish\s*$/m.test(steps),
    "the job publish publishes something other than the tarball of plugin/scripts/pack-publish.mjs",
  );
  for (const text of [
    "download-artifact",
    "gh release create",
    "gh release upload",
    "--clobber",
    "--verify-tag",
  ]) {
    need(release.includes(text), `the job release has no ${text}`);
  }
  need(!release.includes("--target"), "the job release makes the Release with --target");

  const checks = steps.indexOf("- run: bun run check\n");
  const check = steps.indexOf('[[ "$version" =~ ^[0-9]+\\.[0-9]+\\.[0-9]+$ ]]');
  const set = steps.indexOf(
    'npm version "$version" --no-git-tag-version --workspace plugin --no-workspaces-update',
  );
  need(checks !== -1, "the job publish does not run the checks (bun run check)");
  need(
    check !== -1,
    "the version of the tag is not checked to be X.Y.Z (npm version also takes patch, major and the like)",
  );
  need(set > check, "npm version does not write the version of the tag after the check");
  need(checks < set, "the checks run after npm version: they expect the 0.0.0 of the repository");
  need(set < steps.indexOf("- run: bun run build\n"), "npm version does not come before the build");
  need(
    release.includes("needs.publish.outputs.version"),
    "the job release does not take the version of the job publish",
  );
}

function checkPins({ publish, release, ci, actions }, problems) {
  for (const m of [publish, release, ci, ...actions].join("\n").matchAll(/uses: (\S+)/g)) {
    if (LOCAL_ACTIONS.includes(m[1]) || m[1] === "./.github/workflows/ci.yml") continue;
    if (!/@[0-9a-f]{40}$/.test(m[1])) problems.push(`${m[1]} is not pinned to a commit`);
  }
}

function checkVersions({ packageJson, changelog }, problems) {
  const { version } = JSON.parse(packageJson);
  if (version !== VERSION_UNTIL_A_RELEASE_TAG) {
    problems.push(
      `plugin/package.json has the version ${version}, not ${VERSION_UNTIL_A_RELEASE_TAG}: a release's version comes from its tag`,
    );
  }
  if (!/^## \[Unreleased\]$/m.test(changelog)) {
    problems.push('CHANGELOG.md has no section "## [Unreleased]"');
  }
}

function readRepository() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const read = (path) => readFileSync(join(root, path), "utf8");
  return {
    release: read(`${WORKFLOWS}/release.yml`),
    publish: read(`${WORKFLOWS}/publish.yml`),
    ci: read(`${WORKFLOWS}/ci.yml`),
    actions: LOCAL_ACTIONS.map((path) => read(join(path, "action.yml"))),
    packageJson: read("plugin/package.json"),
    changelog: read("CHANGELOG.md"),
  };
}

const input = readRepository();
const problems = [];
checkReleaseWorkflow(input, problems);
checkPublishWorkflow(input, problems);
checkPins(input, problems);
checkVersions(input, problems);
if (problems.length > 0) {
  for (const p of problems) console.error(`NG ${p}`);
  process.exit(1);
}
console.log("OK release workflows and versions");
