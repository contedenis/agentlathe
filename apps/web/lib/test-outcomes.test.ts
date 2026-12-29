import { describe, expect, it } from "vitest";
import {
  headlineOf,
  outcomeOf,
  publishWarning,
  unsettledNote,
} from "./test-outcomes";
import type { TestCaseRow } from "./test-runs";

type Status = NonNullable<TestCaseRow["draft"]>["status"];

const row = (
  published: Status | null,
  draft: Status | null,
  kind: TestCaseRow["kind"] = "failure",
) => {
  const result = (status: Status | null) =>
    status && {
      status,
      reviewed: false,
      answeredAt: "2026-12-28T10:00:00.000Z",
      error: null,
      unmarkedTools: [],
    };
  return { kind, published: result(published), draft: result(draft) };
};

const fixed = row("fail", "pass");
const failing = row("fail", "fail");
const works = row("pass", "pass", "good");
const broken = row("pass", "fail", "good");
const unchecked = row("fail", "unchecked");

describe("outcomeOf", () => {
  it.each([
    ["fail", "pass", "failure", "fixed"],
    ["pass", "pass", "failure", "works"],
    ["pass", "fail", "failure", "broken"],
    ["fail", "fail", "good", "failing"],
    ["unchecked", "pass", "failure", "fixed"],
    ["error", "pass", "good", "works"],
    ["error", "fail", "good", "broken"],
    [null, "fail", "failure", "failing"],
    ["fail", "unchecked", "failure", "unchecked"],
    ["pass", "needs_review", "good", "look"],
    ["pass", "error", "good", "look"],
    ["pass", null, "good", "not_run"],
  ] as const)(
    "published %s, draft %s, %s: %s",
    (published, draft, kind, outcome) => {
      expect(outcomeOf(row(published, draft, kind), true)).toBe(outcome);
    },
  );

  it("looks only at the published agent when there was no draft", () => {
    expect(outcomeOf(row("pass", null), false)).toBe("works");
    expect(outcomeOf(row("fail", null, "good"), false)).toBe("failing");
  });
});

describe("headlineOf", () => {
  it.each([
    [
      [fixed, failing, unchecked, broken],
      "The draft fixes 1 of 2 failures and breaks 1 case",
    ],
    [[fixed, works], "The draft fixes 1 of 1 failure and breaks nothing"],
    [[fixed], "The draft fixes 1 of 1 failure"],
    [
      [fixed, row("pass", "unchecked", "good")],
      "The draft fixes 1 of 1 failure",
    ],
    [[broken, works], "The draft breaks 1 case"],
    [[works, works], "Everything still works with the draft"],
    [
      [works, row("pass", "needs_review", "good")],
      "The draft passes 1 of 2 cases",
    ],
    [[row(null, null)], null],
  ])("%#", (rows, headline) => {
    expect(headlineOf(rows, true)).toBe(headline);
  });

  it("keeps what is not settled out of the score and says how much it is", () => {
    const rows = [
      unchecked,
      unchecked,
      broken,
      row("pass", "needs_review", "good"),
    ];
    expect(headlineOf(rows, true)).toBe("The draft breaks 1 case");
    expect(unsettledNote(rows, true)).toBe(
      "2 cases could not be checked and 1 case needs a look.",
    );
    expect(unsettledNote([fixed, works], true)).toBeNull();
  });

  it("gives no score when no case has a clear result", () => {
    expect(headlineOf([row("error", null), row("error", null)], false)).toBe(
      "No case has a clear result yet",
    );
    expect(headlineOf([unchecked], true)).toBe(
      "No case has a clear result yet",
    );
  });

  it("scores the published agent on its own", () => {
    expect(headlineOf([row("pass", null), row("fail", null)], false)).toBe(
      "The published agent passes 1 of 2 cases",
    );
  });
});

describe("publishWarning", () => {
  const run = {
    running: false,
    withDraft: true,
    draftChanged: false,
    startedAt: "2026-12-28T10:00:00.000Z",
  };
  const saved = { dirty: false, savedAt: "2026-12-28T09:00:00.000Z" };
  const notRun = "The test cases have not run with these changes.";

  it("says nothing without cases, or when they all pass", () => {
    expect(publishWarning({ cases: [], run: null }, saved)).toBeUndefined();
    expect(
      publishWarning({ cases: [fixed, works], run }, saved),
    ).toBeUndefined();
  });

  it("lists what does not pass", () => {
    expect(
      publishWarning(
        { cases: [broken, failing, unchecked, works], run },
        saved,
      ),
    ).toBe(
      "Test cases: 1 broken by this draft, 1 still failing, 1 that could not be checked.",
    );
  });

  it("does not vouch for a draft the cases did not run with", () => {
    const tests = { cases: [works], run };
    expect(publishWarning(tests, { ...saved, dirty: true })).toBe(notRun);
    expect(
      publishWarning(tests, { ...saved, savedAt: "2026-12-28T11:00:00.000Z" }),
    ).toBe(notRun);
    expect(publishWarning({ ...tests, run: null }, saved)).toBe(notRun);
    expect(
      publishWarning({ ...tests, run: { ...run, draftChanged: true } }, saved),
    ).toBe(notRun);
    expect(
      publishWarning({ ...tests, run: { ...run, withDraft: false } }, saved),
    ).toBe(notRun);
  });

  it("says when they are still running", () => {
    expect(
      publishWarning({ cases: [works], run: { ...run, running: true } }, saved),
    ).toBe("The test cases are still running.");
  });
});
