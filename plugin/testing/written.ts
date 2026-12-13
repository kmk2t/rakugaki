import { readdirSync } from "node:fs";
import { join } from "node:path";

/** The one <yyyyMMdd-HHmmss>-<name>.<ext> that the CLI wrote in a fresh folder */
export function writtenIn(folder: string, ext: "png" | "svg", name = "drawing"): string {
  const pattern = new RegExp(`^\\d{8}-\\d{6}-${name}\\.${ext}$`);
  const found = readdirSync(folder).filter((file) => pattern.test(file));
  if (found.length !== 1) {
    throw new Error(
      `expected one ${name}.${ext} in ${folder}, found ${found.join(", ") || "none"}`,
    );
  }
  return join(folder, found[0] as string);
}
