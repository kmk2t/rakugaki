import { type DrawingApp, mountDrawingApp } from "path2draw/ui";
import { afterEach, describe, expect, it } from "vitest";
import { validateSvg } from "../svg.ts";
import { appOptions, paperScale } from "./options.ts";
import { TEXT } from "./text.ts";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.splice(0)) f();
});

it.each([
  [1280, 960, 1],
  [960, 1280, 4 / 3],
  [800, 600, 0.625],
  [2560, 1920, 1],
  [2000, 3000, 4 / 3],
])("scales the tools on %i × %i paper by %f", (width, height, scale) => {
  expect(paperScale(width, height)).toBe(scale);
});

function mount(lang: "en" | "ja" = "en"): { app: DrawingApp; host: HTMLElement } {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;inset:0;width:800px;height:700px";
  document.body.append(host);
  const app = mountDrawingApp(host, {
    ...appOptions(TEXT[lang], lang, false, "plain"),
    width: 800,
    height: 600,
  });
  cleanup.push(() => {
    app.destroy();
    host.remove();
  });
  return { app, host };
}

function stroke(
  host: HTMLElement,
  app: DrawingApp,
  pointerType: "mouse" | "touch",
  points: readonly (readonly [number, number])[],
): void {
  const canvas = host.querySelector("canvas") as HTMLCanvasElement;
  const r = canvas.getBoundingClientRect();
  const fire = (type: string, [x, y]: readonly [number, number]) =>
    canvas.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 7,
        isPrimary: true,
        pointerType,
        button: 0,
        buttons: type === "pointerup" ? 0 : 1,
        clientX: r.left + (x * r.width) / app.drawing.width,
        clientY: r.top + (y * r.height) / app.drawing.height,
      }),
    );
  fire("pointerdown", points[0] as [number, number]);
  for (const p of points.slice(1)) fire("pointermove", p);
  fire("pointerup", points.at(-1) as [number, number]);
}

function pickTool(host: HTMLElement, id: string): void {
  const radio = [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find(
    (r) => r.value === id,
  );
  if (!radio) throw new Error(`no tool ${id}`);
  radio.click();
}

describe("the eraser reaches farther for a finger", () => {
  it.each([
    ["touch", 0],
    ["mouse", 1],
  ] as const)("%s, 30 units away from the line, leaves %i line", (pointerType, left) => {
    const { app, host } = mount();
    stroke(host, app, "mouse", [
      [100, 300],
      [400, 300],
      [700, 300],
    ]);
    expect(app.drawing.shapes).toHaveLength(1);

    pickTool(host, "eraser");
    stroke(host, app, pointerType, [
      [380, 330],
      [400, 330],
      [420, 330],
    ]);
    expect(app.drawing.shapes).toHaveLength(left);
  });
});

it("every tool of the app leaves a drawing that the CLI takes", () => {
  const { app, host } = mount();
  for (const [tool, points] of [
    [
      "pen",
      [
        [100, 100],
        [200, 150],
        [300, 100],
      ],
    ],
    [
      "line",
      [
        [100, 300],
        [400, 300],
      ],
    ],
    [
      "rect",
      [
        [450, 100],
        [650, 250],
      ],
    ],
    [
      "move",
      [
        [550, 100],
        [600, 150],
      ],
    ],
    [
      "edit",
      [
        [100, 300],
        [120, 350],
      ],
    ],
    [
      "partEraser",
      [
        [250, 280],
        [250, 320],
      ],
    ],
  ] as const) {
    pickTool(host, tool);
    stroke(host, app, "mouse", points);
  }
  expect(app.drawing.shapes.length).toBeGreaterThanOrEqual(3);
  const svg = app.drawing.toSVG();
  expect(validateSvg(svg, { width: 800, height: 600 })).toEqual({
    ok: true,
    strokes: app.drawing.shapes.length,
  });
});

it("a text of the text tool, in lines, with & and <, turned and see-through, is one stroke the CLI takes", () => {
  const { app, host } = mount();
  pickTool(host, "text");
  stroke(host, app, "mouse", [[200, 200]]);
  const field = host.querySelector("textarea") as HTMLTextAreaElement;
  expect(field.getAttribute("aria-label")).toBe("Text");
  field.value = "Tom & Jerry\n<b>ログイン</b>";
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(app.drawing.shapes).toHaveLength(1);
  const id = app.drawing.shapes[0]?.id as string;
  app.drawing.update([
    {
      id,
      transform: [0.8, 0.6, -0.6, 0.8, 30, -20],
      style: { fillStyle: "#c81e1e", globalAlpha: 0.5 },
    },
  ]);
  const svg = app.drawing.toSVG();
  expect(svg).toMatch(/<text transform="matrix\([^"]+\)" fill="[^"]+" fill-opacity="0\.5"/);
  expect(svg.match(/<tspan\b/g)).toHaveLength(2);
  expect(svg).toContain("Tom &#38; Jerry");
  expect(validateSvg(svg, { width: 800, height: 600 })).toEqual({ ok: true, strokes: 1 });
});

it("draws with the first color and the thin width, in rakugaki's words", () => {
  const { app, host } = mount("ja");
  stroke(host, app, "mouse", [
    [100, 100],
    [300, 200],
  ]);
  expect(app.drawing.toSVG()).toMatch(/stroke="#111111"[^>]*stroke-width="5"/);
  const names = [...host.querySelectorAll("[aria-label]")].map((e) => e.getAttribute("aria-label"));
  expect(names).toEqual(
    expect.arrayContaining([
      "取り消し",
      "やり直し",
      "全消し",
      "黒",
      "赤",
      "青",
      "緑",
      "細い",
      "太い",
    ]),
  );
  expect(host.textContent).toContain("消しゴム");
});

it("on a background picture, offers the same four colors, starts in red, and takes any color from the color input", () => {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;inset:0;width:800px;height:700px";
  document.body.append(host);
  const app = mountDrawingApp(host, {
    ...appOptions(TEXT.en, "en", false, "plain", { scale: 1 }),
    width: 800,
    height: 600,
  });
  cleanup.push(() => {
    app.destroy();
    host.remove();
  });
  const radios = [...host.querySelectorAll<HTMLInputElement>(".p2d-palette input[type=radio]")];
  expect(radios.map((r) => r.value)).toEqual(["#111111", "#c81e1e", "#1d4ed8", "#15803d"]);
  stroke(host, app, "mouse", [
    [100, 100],
    [300, 200],
  ]);
  expect(app.drawing.toSVG()).toContain('stroke="#c81e1e"');

  const any = host.querySelector(".p2d-palette input[type=color]") as HTMLInputElement;
  any.value = "#ff8800";
  any.dispatchEvent(new Event("input", { bubbles: true }));
  stroke(host, app, "mouse", [
    [100, 300],
    [300, 400],
  ]);
  const svg = app.drawing.toSVG();
  expect(svg).toContain('stroke="#ff8800"');
  expect(validateSvg(svg, { width: 800, height: 600 })).toEqual({ ok: true, strokes: 2 });
});

it("lines, boxes, texts, dashes and see-through shapes are taken by the CLI, also in groups", () => {
  const { app } = mount();
  const style = { strokeStyle: "#111111", lineWidth: 5, lineDash: [8, 4], lineDashOffset: 2 };
  app.drawing.update([
    { id: "line", d: "M 10 10 L 200 10", style },
    { id: "box", d: "M 10 40 H 200 V 100 H 10 Z", style: { ...style, globalAlpha: 0.5 } },
    { id: "fill", d: "M 10 120 H 90 V 180 Z", style: { fillStyle: "#c81e1e" } },
    {
      id: "words",
      d: "M 10 200 H 90 V 224 H 10 Z",
      text: { value: "a & b", size: 20, family: "sans-serif" },
      style: { fillStyle: "#111111" },
    },
  ]);
  const size = { width: 800, height: 600 };
  expect(validateSvg(app.drawing.toSVG(), size)).toEqual({ ok: true, strokes: 4 });
  const inner = app.drawing.group(["box", "fill"]) as string;
  app.drawing.group(["line", inner, "words"]);
  const grouped = app.drawing.toSVG();
  expect(grouped.match(/<g>/g)).toHaveLength(2);
  expect(validateSvg(grouped, size)).toEqual({ ok: true, strokes: 4 });
});

it("offers no way to put a picture in the drawing, which the CLI would refuse", () => {
  const { host } = mount();
  expect(host.querySelector('input[type="file"]')).toBeNull();
});
