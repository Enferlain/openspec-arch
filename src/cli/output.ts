/**
 * Output conventions shared by every command (design D12).
 *
 * A command produces a result value. With `--json` the value is written as a
 * single JSON document carrying the output format version; otherwise the
 * command's text rendering is written. Commands never print directly, so the
 * two forms always carry the same content.
 */

/** Version of the JSON output envelope. */
export const OUTPUT_FORMAT_VERSION = 1;

export interface Writer {
  write(text: string): void;
}

export interface CommandOutput<T> {
  /** The structured result, serialized as-is under `--json`. */
  data: T;
  /** The human-readable rendering of `data`. */
  text: string;
}

export function emit<T>(out: Writer, output: CommandOutput<T>, json: boolean): void {
  if (json) {
    out.write(`${JSON.stringify({ version: OUTPUT_FORMAT_VERSION, ...wrap(output.data) }, null, 2)}\n`);
    return;
  }
  out.write(output.text.endsWith("\n") || output.text === "" ? output.text : `${output.text}\n`);
}

function wrap<T>(data: T): Record<string, unknown> {
  if (data !== null && typeof data === "object" && !Array.isArray(data)) {
    return data as Record<string, unknown>;
  }
  return { result: data };
}
