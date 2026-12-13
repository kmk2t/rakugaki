// The time budget of the browser tests on CI, in proportion to the number of tests, so that new tests
// raise it and slower tests do not:
//   E2E_BUDGET_FIXED_SECONDS + E2E_BUDGET_SECONDS_PER_TEST × (the tests collected so far, not skipped)
// The run fails when it is over the budget (the files that did not finish are listed), when one test takes
// longer than E2E_TEST_LIMIT_SECONDS, or when one file takes longer than E2E_FILE_LIMIT_SECONDS
// (those are listed by name). Locally none is set and there is no limit.
// vitest.cancelCurrentRun() is not used: in browser mode it does not stop files that are already dispatched.
import { appendFileSync } from "node:fs";
import { relative } from "node:path";

const SHOW_MAX = 30;
const FLUSH_DELAY_MS = 200;

const seconds = (name) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : 0;
};

export default class E2eLimitReporter {
  #timer;
  #startedAt = 0;
  #fixed = seconds("E2E_BUDGET_FIXED_SECONDS");
  #perTest = seconds("E2E_BUDGET_SECONDS_PER_TEST");
  #testLimit = seconds("E2E_TEST_LIMIT_SECONDS");
  #fileLimit = seconds("E2E_FILE_LIMIT_SECONDS");
  #tests = 0;
  #specs = new Map();
  #collected = new Set();
  #ended = new Map();
  #slowTests = [];
  #slowFiles = [];
  #stopped = false;

  onInit() {
    this.#startedAt = performance.now();
    this.#arm();
  }

  onTestRunStart(specifications) {
    for (const spec of specifications) {
      this.#specs.set(
        key(spec.project.name, spec.moduleId),
        label(spec.project.name, spec.moduleId),
      );
    }
  }

  onTestModuleCollected(testModule) {
    const k = key(testModule.project.name, testModule.moduleId);
    if (this.#collected.has(k)) return;
    this.#collected.add(k);
    for (const test of testModule.children.allTests()) {
      if (test.options.mode !== "skip" && test.options.mode !== "todo") this.#tests += 1;
    }
    this.#arm();
  }

  onTestCaseResult(testCase) {
    const ms = testCase.diagnostic()?.duration ?? 0;
    if (this.#testLimit && ms > this.#testLimit * 1000) {
      this.#slowTests.push(
        `${label(testCase.project.name, testCase.module.moduleId)} > ${testCase.fullName}: ${sec(ms)}`,
      );
    }
  }

  onTestModuleEnd(testModule) {
    this.#ended.set(key(testModule.project.name, testModule.moduleId), testModule);
    const ms = testModule.diagnostic().duration;
    if (this.#fileLimit && ms > this.#fileLimit * 1000) {
      this.#slowFiles.push(`${label(testModule.project.name, testModule.moduleId)}: ${sec(ms)}`);
    }
  }

  onTestRunEnd() {
    clearTimeout(this.#timer);
    if (this.#stopped) return;
    const lines = [];
    if (this.#budget()) {
      lines.push(
        `E2E time: ${sec(performance.now() - this.#startedAt)} of the budget ${this.#budgetText()}.`,
      );
    }
    const over = [];
    if (this.#slowTests.length > 0) {
      over.push(
        `Tests over E2E_TEST_LIMIT_SECONDS (${this.#testLimit} s):`,
        ...list(this.#slowTests),
      );
    }
    if (this.#slowFiles.length > 0) {
      over.push(
        `Files over E2E_FILE_LIMIT_SECONDS (${this.#fileLimit} s):`,
        ...list(this.#slowFiles),
      );
    }
    if (over.length > 0) {
      const head =
        "E2E time limit of one test or one file reached; the run fails. Make them faster.";
      console.log(`\n::error title=E2E time limit::${head}`);
      lines.push(head, ...over);
      process.exitCode = 1;
    }
    if (lines.length === 0) return;
    console.log(`\n${lines.join("\n")}`);
    summary(lines);
  }

  #budget() {
    if (!this.#fixed && !this.#perTest) return 0;
    return this.#fixed + this.#perTest * this.#tests;
  }

  #budgetText() {
    return `${this.#budget().toFixed(1)} s (${this.#fixed} s + ${this.#perTest} s × ${this.#tests} tests)`;
  }

  #arm() {
    const budget = this.#budget();
    if (!budget || this.#stopped) return;
    clearTimeout(this.#timer);
    const left = this.#startedAt + budget * 1000 - performance.now();
    this.#timer = setTimeout(() => this.#stop(), Math.max(0, left));
  }

  #stop() {
    if (this.#stopped) return;
    this.#stopped = true;
    let passed = 0;
    let skippedInDone = 0;
    const failedTests = [];
    for (const mod of this.#ended.values()) {
      const tests = [...mod.children.allTests()];
      if (mod.state() === "failed" && !tests.some((t) => t.result().state === "failed")) {
        failedTests.push({
          name: `${label(mod.project.name, mod.moduleId)} (failed to load)`,
          message: errorText(mod.errors()),
        });
      }
      for (const test of tests) {
        const result = test.result();
        if (result.state === "passed") passed += 1;
        else if (result.state === "failed")
          failedTests.push({ name: test.fullName, message: errorText(result.errors) });
        else skippedInDone += 1;
      }
    }
    const notRun = [...this.#specs].filter(([k]) => !this.#ended.has(k)).map(([, file]) => file);
    const head =
      `E2E time budget ${this.#budgetText()} reached; the run fails. ` +
      `Finished files: ${this.#ended.size} ` +
      `(${passed} passed, ${failedTests.length} failed, ${skippedInDone} skipped). ` +
      `Files that did not finish: ${this.#specs.size === 0 ? "all (the run had not started)" : notRun.length}. ` +
      "Make the tests faster (the budget grows with the number of tests, see CONTRIBUTING.md).";
    const lines = [head];
    if (failedTests.length > 0) {
      lines.push("", "Failed tests:");
      for (const f of failedTests.slice(0, SHOW_MAX))
        lines.push(`- ${f.name}${f.message ? `: ${f.message}` : ""}`);
    }
    if (notRun.length > 0) lines.push("", "Files that did not finish:", ...list(notRun));
    console.log(`\n::error title=E2E time budget::${head}`);
    console.log(lines.join("\n"));
    summary(lines);
    process.exitCode = 1;
    setTimeout(() => process.exit(), FLUSH_DELAY_MS);
  }
}

function list(items) {
  const lines = items.slice(0, SHOW_MAX).map((item) => `- ${item}`);
  if (items.length > SHOW_MAX) lines.push(`- and ${items.length - SHOW_MAX} more`);
  return lines;
}

function summary(lines) {
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### E2E time\n\n${lines.join("\n")}\n\n`);
}

function sec(ms) {
  return `${(ms / 1000).toFixed(1)} s`;
}

function label(project, file) {
  return `${project ? `|${project}| ` : ""}${relative(process.cwd(), file)}`;
}

function key(project, file) {
  return `${project}\u0000${file}`;
}

function errorText(errors) {
  const first = errors?.[0];
  return first?.message ? String(first.message).split("\n")[0] : "";
}
