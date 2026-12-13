import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { relative } from "node:path";

const MARK = /<!-- generated:([\w-]+) -->([\s\S]*?)<!-- \/generated:\1 -->/g;

const blockOrInline = (text) => (text.includes("\n") ? `\n\n${text.trimEnd()}\n\n` : text);

export function updateGenerated({ parts, prefix, check, root, command }) {
  const problems = [];
  for (const [file, texts] of parts) {
    const name = relative(root, file);
    if (!existsSync(file)) {
      problems.push(`${name} is missing`);
      continue;
    }
    const current = readFileSync(file, "utf8");
    const found = new Set();
    const next = current.replace(MARK, (whole, part) => {
      if (!part.startsWith(prefix)) return whole;
      found.add(part);
      if (!Object.hasOwn(texts, part)) {
        problems.push(`${name} has the mark generated:${part}, which ${command} does not make`);
        return whole;
      }
      return `<!-- generated:${part} -->${blockOrInline(texts[part])}<!-- /generated:${part} -->`;
    });
    for (const part of Object.keys(texts).filter((p) => !found.has(p))) {
      problems.push(
        `${name} has no <!-- generated:${part} --><!-- /generated:${part} --> for the text that ${command} makes`,
      );
    }
    if (next === current) {
      console.log(`OK ${name}`);
    } else if (check) {
      problems.push(`${name} is out of date. Run \`${command}\` and commit it`);
    } else {
      writeFileSync(file, next);
      console.log(`wrote ${name}`);
    }
  }
  return problems;
}

const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;
const widthOnScreen = (text) => [...text].reduce((sum, char) => sum + (WIDE.test(char) ? 2 : 1), 0);

export function markdownTable([head, ...rows]) {
  const all = [head, ...rows];
  const widths = head.map((_, i) => Math.max(3, ...all.map((row) => widthOnScreen(row[i]))));
  const padded = (cell, width) => cell + " ".repeat(width - widthOnScreen(cell));
  const line = (row) => `| ${row.map((cell, i) => padded(cell, widths[i])).join(" | ")} |`;
  return [
    line(head),
    `| ${widths.map((w) => "-".repeat(w)).join(" | ")} |`,
    ...rows.map(line),
  ].join("\n");
}
