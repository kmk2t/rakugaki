import { readFile, stat } from "node:fs/promises";
import { MAX_BODY_BYTES } from "./options.ts";
import { isObject } from "./relay.ts";

export class DraftError extends Error {}

/**
 * Reads the file of --draft: the input of path2draw_edit_shapes. Only checks that it is a JSON
 * object no larger than a request; the page checks the shapes as the tool does.
 */
export async function readDraft(path: string): Promise<Record<string, unknown>> {
  let text: string;
  try {
    const { size } = await stat(path);
    if (size > MAX_BODY_BYTES) {
      throw new DraftError(`--draft is too large (${size} bytes; up to ${MAX_BODY_BYTES} bytes)`);
    }
    text = await readFile(path, "utf8");
  } catch (e) {
    if (e instanceof DraftError) throw e;
    throw new DraftError(`Cannot read --draft: ${e instanceof Error ? e.message : String(e)}`);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw new DraftError(`--draft is not JSON: ${message.split("\n")[0]}`);
  }
  if (!isObject(value)) {
    throw new DraftError("--draft must be a JSON object: the input of path2draw_edit_shapes");
  }
  return value;
}
