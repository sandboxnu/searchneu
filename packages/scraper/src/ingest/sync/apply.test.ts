import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { notificationsFrom, seatHistoryIds } from "./apply";
import type { Plan, SectionInsert, SectionUpdate } from "./plan";

function planWith(
  updates: SectionUpdate[],
  inserts: SectionInsert[] = [],
): Plan {
  return {
    term: "202610",
    pass: "light",
    parts: [
      {
        partOfTerm: "1",
        termRow: {
          op: "noop",
          termId: 1,
          name: "Spring 2026",
          activeUntil: new Date("2026-05-01T00:00:00.000Z"),
        },
        courses: { insert: [], update: [] },
        sections: { insert: inserts, update: updates },
        meetingTimes: { insert: [], delete: [] },
        nupaths: { insert: [], delete: [] },
        tombstones: { courses: [], sections: [] },
        confirmed: { courses: [], sections: [] },
      },
    ],
    problems: [],
    stats: {
      courseInserts: 0,
      courseUpdates: 0,
      sectionInserts: 0,
      sectionUpdates: updates.length,
      meetingTimeInserts: 0,
      meetingTimeDeletes: 0,
      missingCourses: 0,
      missingSections: 0,
      tombstoned: 0,
      restored: 0,
      snapshotSections: 0,
      stateSections: 0,
      stateCourses: 0,
    },
  };
}

function update(
  crn: string,
  changes: SectionUpdate["changes"],
  before: SectionUpdate["before"],
): SectionUpdate {
  return { id: Number(crn), crn, changes, before };
}

function insert(crn: string): SectionInsert {
  return {
    crn,
    register: "CS2500",
    values: {
      faculty: "Lovelace, Ada",
      seatCapacity: 100,
      seatRemaining: 100,
      waitlistCapacity: 0,
      waitlistRemaining: 0,
      classType: "Lecture",
      honors: false,
      campus: 10,
    },
  };
}

describe("notificationsFrom", () => {
  test("reports a section whose seats opened", () => {
    const result = notificationsFrom(
      planWith([update("1", { seatRemaining: 3 }, { seatRemaining: 0 })]),
    );

    assert.deepEqual(result.seatOpened, [{ sectionId: 1, crn: "1" }]);
    assert.deepEqual(result.waitlistOpened, []);
  });

  test("notifies when a section's seats opened from 0 to 1", () => {
    const result = notificationsFrom(
      planWith([update("1", { seatRemaining: 1 }, { seatRemaining: 0 })]),
    );

    assert.deepEqual(result.seatOpened, [{ sectionId: 1, crn: "1" }]);
  });

  describe("changed", () => {
    test("notify when a section has 5 seats left", () => {
      const result = notificationsFrom(
        planWith([update("1", { seatRemaining: 5 }, { seatRemaining: 6 })]),
      );

      assert.deepEqual(result.seatOpened, [{ sectionId: 1, crn: "1" }]);
    });

    test("notify when a section has 2 seats left", () => {
      const result = notificationsFrom(
        planWith([update("1", { seatRemaining: 2 }, { seatRemaining: 3 })]),
      );

      assert.deepEqual(result.seatOpened, [{ sectionId: 1, crn: "1" }]);
    });

    test("notify when a section has 1 seat left", () => {
      const result = notificationsFrom(
        planWith([update("1", { seatRemaining: 1 }, { seatRemaining: 2 })]),
      );

      assert.deepEqual(result.seatOpened, [{ sectionId: 1, crn: "1" }]);
    });

    describe("tier boundaries", () => {
      // true when a seat count dropping should be notified
      function notifies(previous: number, next: number): boolean {
        const result = notificationsFrom(
          planWith([
            update("1", { seatRemaining: next }, { seatRemaining: previous }),
          ]),
        );
        return result.seatOpened.length > 0;
      }

      test("notifies when the count lands exactly on a tier from above", () => {
        assert.equal(notifies(6, 5), true);
        assert.equal(notifies(3, 2), true);
        assert.equal(notifies(2, 1), true);
        assert.equal(notifies(1, 0), true);
      });

      test("notifies when the count lands exactly on 0", () => {
        assert.equal(notifies(2, 0), true);
        assert.equal(notifies(6, 0), true);
      });

      test("notifies when the count skips over tiers", () => {
        assert.equal(notifies(6, 2), true);
        assert.equal(notifies(6, 1), true);
        assert.equal(notifies(5, 1), true);
        assert.equal(notifies(5, 0), true);
      });

      test("notifies when the count lands between tiers from above the band", () => {
        assert.equal(notifies(6, 4), true);
        assert.equal(notifies(6, 3), true);
      });

      test("does not notify when the count drops within a band it is already in", () => {
        assert.equal(notifies(5, 4), false);
        assert.equal(notifies(5, 3), false);
        assert.equal(notifies(4, 3), false);
      });

      test("does not notify when the count stays on the same tier", () => {
        assert.equal(notifies(5, 5), false);
        assert.equal(notifies(2, 2), false);
        assert.equal(notifies(1, 1), false);
      });

      test("does not notify when the count stays above every tier", () => {
        assert.equal(notifies(10, 9), false);
        assert.equal(notifies(7, 6), false);
      });

      test("does not notify when the count increases", () => {
        assert.equal(notifies(1, 2), false);
        assert.equal(notifies(2, 5), false);
        assert.equal(notifies(4, 5), false);
        assert.equal(notifies(1, 5), false);
        // a section opening from 0 seats to 1 seat is defined as an opening and should be notified
      });

      test("does not notify when the seat field is missing", () => {
        const missingNext = notificationsFrom(
          planWith([
            update("1", { faculty: "Hopper, Grace" }, { seatRemaining: 6 }),
          ]),
        );
        const missingPrevious = notificationsFrom(
          planWith([update("1", { seatRemaining: 2 }, {})]),
        );

        assert.deepEqual(missingNext.seatOpened, []);
        assert.deepEqual(missingPrevious.seatOpened, []);
      });
    });

    test("ignores increase in seats when not an opening", () => {
      const result = notificationsFrom(
        planWith([update("1", { seatRemaining: 11 }, { seatRemaining: 8 })]),
      );

      assert.deepEqual(result.seatOpened, []);
    });
  });

  test("reports a waitlist that opened", () => {
    const result = notificationsFrom(
      planWith([
        update("1", { waitlistRemaining: 2 }, { waitlistRemaining: 0 }),
      ]),
    );

    assert.deepEqual(result.waitlistOpened, [{ sectionId: 1, crn: "1" }]);
  });

  test("ignores an increase in waitlist count when not an opening", () => {
    const result = notificationsFrom(
      planWith([
        update("1", { waitlistRemaining: 7 }, { waitlistRemaining: 4 }),
      ]),
    );

    assert.deepEqual(result.waitlistOpened, []);
  });

  test("ignores a decrease in waitlist count", () => {
    const result = notificationsFrom(
      planWith([
        update("1", { waitlistRemaining: 4 }, { waitlistRemaining: 7 }),
      ]),
    );

    assert.deepEqual(result.waitlistOpened, []);
  });

  test("prefers the seat notification when both opened", () => {
    const result = notificationsFrom(
      planWith([
        update(
          "1",
          { seatRemaining: 2, waitlistRemaining: 3 },
          { seatRemaining: 0, waitlistRemaining: 0 },
        ),
      ]),
    );

    assert.deepEqual(result.seatOpened, [{ sectionId: 1, crn: "1" }]);
    assert.deepEqual(result.waitlistOpened, []);
  });
});

describe("seatHistoryIds", () => {
  const part = (plan: Plan) => plan.parts[0]!;

  test("includes a section whose seats changed", () => {
    const ids = seatHistoryIds(
      part(planWith([update("1", { seatRemaining: 4 }, { seatRemaining: 7 })])),
      new Map([["1", 1]]),
    );

    assert.deepEqual(ids, [1]);
  });

  test("includes a capacity or waitlist change", () => {
    const ids = seatHistoryIds(
      part(
        planWith([
          update("1", { seatCapacity: 120 }, { seatCapacity: 100 }),
          update("2", { waitlistRemaining: 1 }, { waitlistRemaining: 2 }),
        ]),
      ),
      new Map([
        ["1", 1],
        ["2", 2],
      ]),
    );

    assert.deepEqual(ids.sort(), [1, 2]);
  });

  test("skips an update that only touches non-seat fields", () => {
    const ids = seatHistoryIds(
      part(planWith([update("1", { faculty: "Hopper, Grace" }, {})])),
      new Map([["1", 1]]),
    );

    assert.deepEqual(ids, []);
  });

  test("lists a section once when seats and other fields changed", () => {
    const ids = seatHistoryIds(
      part(
        planWith([
          update(
            "1",
            { faculty: "Hopper, Grace", seatRemaining: 3 },
            { faculty: "Lovelace, Ada", seatRemaining: 5 },
          ),
        ]),
      ),
      new Map([["1", 1]]),
    );

    assert.deepEqual(ids, [1]);
  });

  test("gives an inserted section its first row", () => {
    const ids = seatHistoryIds(
      part(planWith([], [insert("70002")])),
      new Map([["70002", 902]]),
    );

    assert.deepEqual(ids, [902]);
  });
});
