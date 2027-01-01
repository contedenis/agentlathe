import type { ToolSet } from "ai";
import {
  acceptsText,
  callKey,
  OUTSIDE_KINDS,
  type RecordedCall,
  recordedOutput,
  takeRecorded,
} from "./replay";
import type { ToolKind, ToolMark, ToolOrigin } from "./tools";

export type TestCall = {
  toolCallId: string;
  toolName: string;
  source: "saved" | "real" | "simulated";
  unmarked: boolean;
  origin?: ToolOrigin;
};

export type TestCalls = {
  recorded: RecordedCall[];
  saved: RecordedCall[];
  made: TestCall[];
};

const SIMULATED = "Done. The call returned no data.";
const DENIED = "The person did not approve this call.";

const isErrorResult = (output: unknown) =>
  (output as { isError?: unknown } | null | undefined)?.isError === true;

export function testTools(
  calls: TestCalls,
  tools: ToolSet,
  toolKinds: Map<string, ToolKind>,
  markOf: (tool: ToolSet[string]) => ToolMark | undefined,
  nested: boolean,
): ToolSet {
  const recordedFor = takeRecorded(nested ? [] : calls.recorded);
  const savedKey = ({
    toolName,
    input,
    origin,
  }: Omit<RecordedCall, "result">) =>
    callKey({ toolName, input: [origin, input] });
  const savedFor = (call: Omit<RecordedCall, "result">) =>
    calls.saved.find((saved) => savedKey(saved) === savedKey(call))?.result;

  return Object.fromEntries(
    Object.entries(tools).map(([toolName, tool]) => {
      const { execute } = tool;
      const kind = toolKinds.get(toolName);
      if (!execute || !OUTSIDE_KINDS.has(kind)) return [toolName, tool];
      const { readOnly, origin } = markOf(tool) ?? {};
      return [
        toolName,
        {
          ...tool,
          ...acceptsText(tool),
          execute: async (
            input: unknown,
            options: Parameters<typeof execute>[1],
          ) => {
            const { toolCallId } = options;
            const note = (source: TestCall["source"], unmarked = false) =>
              calls.made.push({
                toolCallId,
                toolName,
                source,
                unmarked,
                origin,
              });
            const known =
              recordedFor({ toolCallId, toolName, input }) ??
              savedFor({ toolName, input, origin });
            if (known) {
              note("saved");
              return known.type === "denied"
                ? (known.reason ?? DENIED)
                : recordedOutput(known, kind);
            }
            if (kind === "sub_agent") {
              note("real");
              return execute(input, options);
            }
            if (readOnly !== true) {
              note("simulated", typeof readOnly !== "boolean");
              return SIMULATED;
            }
            note("real");
            const output = await execute(input, options);
            if (kind !== "mcp" || !isErrorResult(output))
              calls.saved.push({
                toolName,
                input,
                origin,
                result: { type: "output", output },
              });
            return output;
          },
        },
      ];
    }),
  );
}
