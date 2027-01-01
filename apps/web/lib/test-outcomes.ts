import type { TestCaseRow, TestRunState } from "./test-runs";

export const OUTCOMES = [
  "broken",
  "failing",
  "unchecked",
  "look",
  "fixed",
  "works",
  "not_run",
] as const;
export type Outcome = (typeof OUTCOMES)[number];

type Judged = Pick<TestCaseRow, "kind" | "published" | "draft">;

export function outcomeOf(
  { kind, published, draft }: Judged,
  withDraft: boolean,
): Outcome {
  const status = (withDraft ? draft : published)?.status;
  if (!status) return "not_run";
  if (status === "unchecked") return "unchecked";
  if (status === "error" || status === "needs_review") return "look";
  const before = withDraft ? published?.status : undefined;
  const worked =
    before === "pass" || (before !== "fail" && kind === "good" && withDraft);
  if (status === "pass")
    return withDraft && !worked && (before === "fail" || kind === "failure")
      ? "fixed"
      : "works";
  return worked ? "broken" : "failing";
}

const cases = (count: number) => `${count} ${count === 1 ? "case" : "cases"}`;

export function headlineOf(rows: Judged[], withDraft: boolean): string | null {
  const outcomes = rows.map((row) => outcomeOf(row, withDraft));
  const count = (outcome: Outcome) =>
    outcomes.filter((value) => value === outcome).length;
  if (count("not_run") === rows.length) return null;
  if (count("not_run") + count("unchecked") + count("look") === rows.length)
    return "No case has a clear result yet";
  if (!withDraft)
    return `The published agent passes ${count("works")} of ${cases(rows.length)}`;

  const failures = count("fixed") + count("failing");
  const broken = count("broken");
  const allSettled = failures + broken + count("works") === rows.length;
  if (failures > 0) {
    const fixes = `The draft fixes ${count("fixed")} of ${failures} ${failures === 1 ? "failure" : "failures"}`;
    if (broken > 0) return `${fixes} and breaks ${cases(broken)}`;
    return count("works") > 0 && allSettled
      ? `${fixes} and breaks nothing`
      : fixes;
  }
  if (broken > 0) return `The draft breaks ${cases(broken)}`;
  return allSettled
    ? "Everything still works with the draft"
    : `The draft passes ${count("works")} of ${cases(rows.length)}`;
}

export function unsettledNote(
  rows: Judged[],
  withDraft: boolean,
): string | null {
  const outcomes = rows.map((row) => outcomeOf(row, withDraft));
  const unchecked = outcomes.filter((value) => value === "unchecked").length;
  const look = outcomes.filter((value) => value === "look").length;
  const parts = [
    unchecked > 0 && `${cases(unchecked)} could not be checked`,
    look > 0 && `${cases(look)} ${look === 1 ? "needs" : "need"} a look`,
  ].filter(Boolean);
  return parts.length > 0 ? `${parts.join(" and ")}.` : null;
}

const MAX_ROUNDING = 0.05;

function comparedCosts(
  before: number,
  after: number,
  change: number | null,
): string[] {
  const largest = Math.max(before, after);
  const write = (usd: number, decimals: number) => {
    if (usd === 0) return "$0";
    const text = usd.toFixed(decimals);
    return Number(text) === 0
      ? `<$${(10 ** -decimals).toFixed(decimals)}`
      : `$${text}`;
  };
  for (let decimals = 2; ; decimals++) {
    const texts = [before, after].map((usd) => write(usd, decimals));
    const rounding = Math.abs(Number(largest.toFixed(decimals)) - largest);
    const clear =
      rounding <= largest * MAX_ROUNDING &&
      (change === 0 || texts[0] !== texts[1]);
    if (clear || decimals === 20) return texts;
  }
}

export function costNote(rows: Judged[]): string {
  const pairs = rows.flatMap(({ published, draft }) => {
    const comparable = [published, draft].every(
      (result) => result?.status !== "error" && result?.status !== "unchecked",
    );
    const before = published?.costUsd;
    const after = draft?.costUsd;
    return comparable && before != null && after != null
      ? [{ before, after }]
      : [];
  });
  if (pairs.length === 0)
    return "No case has a cost to compare for both answers.";
  const before = pairs.reduce((sum, pair) => sum + pair.before, 0);
  const after = pairs.reduce((sum, pair) => sum + pair.after, 0);
  const counted =
    pairs.length === rows.length
      ? cases(rows.length)
      : `${pairs.length} of ${cases(rows.length)}`;
  const percent =
    before === 0 ? null : Math.round(((after - before) / before) * 100);
  const change =
    percent === null
      ? ""
      : ` (${percent > 0 ? "+" : percent < 0 ? "−" : ""}${Math.abs(percent)}%)`;
  const [published, draft] = comparedCosts(before, after, percent);
  return `Cost of the agent's answers to ${counted}: published ${published}, draft ${draft}${change}. The judge is not included.`;
}

export type DraftTests = {
  cases: Judged[];
  run: Pick<
    TestRunState,
    "running" | "startedAt" | "withDraft" | "draftChanged"
  > | null;
};

function ranThisDraft(
  run: DraftTests["run"],
  draftSavedAt: string | null,
): boolean {
  return (
    run?.withDraft === true &&
    !run.draftChanged &&
    draftSavedAt !== null &&
    Date.parse(draftSavedAt) <= Date.parse(run.startedAt)
  );
}

export function publishWarning(
  { cases: rows, run }: DraftTests,
  draft: { dirty: boolean; savedAt: string | null },
): string | undefined {
  if (rows.length === 0) return undefined;
  if (draft.dirty || !ranThisDraft(run, draft.savedAt))
    return "The test cases have not run with these changes.";
  if (run?.running) return "The test cases are still running.";
  const outcomes = rows.map((row) => outcomeOf(row, true));
  const parts = (
    [
      ["broken", "broken by this draft"],
      ["failing", "still failing"],
      ["unchecked", "that could not be checked"],
      ["look", "that needs a look"],
      ["not_run", "not run"],
    ] as const
  ).flatMap(([outcome, text]) => {
    const count = outcomes.filter((value) => value === outcome).length;
    return count > 0 ? [`${count} ${text}`] : [];
  });
  return parts.length > 0 ? `Test cases: ${parts.join(", ")}.` : undefined;
}
