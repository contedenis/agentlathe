import { describe, expect, it } from "vitest";
import {
  costNote,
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
      costUsd: null,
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
    ["pass", "pass", "written", "works"],
    ["pass", "fail", "written", "broken"],
    ["fail", "pass", "written", "fixed"],
    ["fail", "fail", "written", "failing"],
    [null, "pass", "written", "works"],
    [null, "fail", "written", "failing"],
    ["error", "pass", "written", "works"],
    ["error", "fail", "written", "failing"],
    [null, null, "written", "not_run"],
  ] as const)(
    "published %s, draft %s, %s: %s",
    (published, draft, kind, outcome) => {
      expect(outcomeOf(row(published, draft, kind), true)).toBe(outcome);
    },
  );

  it("looks only at the published agent when there was no draft", () => {
    expect(outcomeOf(row("pass", null), false)).toBe("works");
    expect(outcomeOf(row("fail", null, "good"), false)).toBe("failing");
    expect(outcomeOf(row("pass", null, "written"), false)).toBe("works");
    expect(outcomeOf(row("fail", null, "written"), false)).toBe("failing");
    expect(outcomeOf(row(null, null, "written"), false)).toBe("not_run");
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

describe("costNote", () => {
  const priced = (
    published: number | null,
    draft: number | null,
    statuses: [Status, Status] = ["pass", "pass"],
  ) => {
    const base = row(...statuses);
    return {
      ...base,
      published: base.published && { ...base.published, costUsd: published },
      draft: base.draft && { ...base.draft, costUsd: draft },
    };
  };
  const note = (counted: string, totals: string) =>
    `Cost of the agent's answers to ${counted}: ${totals}. The judge is not included.`;
  const nothing = "No case has a cost to compare for both answers.";

  it("adds up both sides of the cases it can compare", () => {
    expect(
      costNote([
        priced(0.07, 0.05),
        priced(0.05, 0.03, ["fail", "needs_review"]),
      ]),
    ).toBe(note("2 cases", "published $0.12, draft $0.08 (−33%)"));
  });

  it("leaves out of both totals a case that either side could not answer", () => {
    expect(
      costNote([
        priced(0.1, 0.2),
        priced(5, 5, ["error", "pass"]),
        priced(5, 5, ["pass", "error"]),
        priced(5, 5, ["unchecked", "pass"]),
        priced(5, 5, ["pass", "unchecked"]),
        priced(5, null),
        priced(null, 5),
        row("pass", null),
        row(null, "pass"),
      ]),
    ).toBe(note("1 of 9 cases", "published $0.10, draft $0.20 (+100%)"));
  });

  it("speaks of one case in the singular", () => {
    expect(costNote([priced(0.02, 0.02)])).toBe(
      note("1 case", "published $0.02, draft $0.02 (0%)"),
    );
  });

  it("shows no total when no case has a price on both sides", () => {
    expect(costNote([priced(null, null), priced(null, null)])).toBe(nothing);
    expect(costNote([priced(0.1, null), priced(null, 0.1)])).toBe(nothing);
  });

  it("keeps a real cost of zero, and gives no percentage over it", () => {
    expect(costNote([priced(0.5, 0)])).toBe(
      note("1 case", "published $0.50, draft $0 (−100%)"),
    );
    expect(costNote([priced(0, 0.5)])).toBe(
      note("1 case", "published $0, draft $0.50"),
    );
    expect(costNote([priced(0, 0)])).toBe(
      note("1 case", "published $0, draft $0"),
    );
  });

  it.each([
    [0.0101, 0.0149, "published $0.010, draft $0.015 (+48%)"],
    [0.0168, 0.0108, "published $0.017, draft $0.011 (−36%)"],
    [0.05, 0.048, "published $0.050, draft $0.048 (−4%)"],
    [0.00999, 0.01001, "published $0.01, draft $0.01 (0%)"],
    [0.0000392, 0.0000462, "published $0.000039, draft $0.000046 (+18%)"],
    [0.0012, 0.00002, "published $0.0012, draft <$0.0001 (−98%)"],
    [0.00001, 0.5, "published <$0.01, draft $0.50 (+4999900%)"],
    [0.00001, 0, "published $0.00001, draft $0 (−100%)"],
    [3.2, 1.6, "published $3.20, draft $1.60 (−50%)"],
  ])(
    "tells %s from %s with the same precision for both",
    (before, after, totals) => {
      expect(costNote([priced(before, after)])).toBe(note("1 case", totals));
    },
  );

  it("never shows two equal amounts with a change, nor a cost as nothing", () => {
    const amounts = [1e-9, 3e-6, 0.00004, 0.0007, 0.0099, 0.0101, 0.25, 9.999];
    for (const before of amounts)
      for (const factor of [0.5, 0.9, 0.99, 1, 1.01, 1.1, 3, 1000]) {
        const text = costNote([priced(before, before * factor)]);
        const [, published, draft, percent] =
          text.match(/published (\S+), draft (\S+) \((\S+)%\)/) ?? [];
        expect(published === draft && percent !== "0", text).toBe(false);
        expect(text).not.toMatch(/\$0(\.0+)?[ ,]/);
      }
  });

  it("writes very small amounts like the rest of the dashboard", () => {
    expect(costNote([priced(0.0004, 0.0003999)])).toBe(
      note("1 case", "published $0.0004, draft $0.0004 (0%)"),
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
