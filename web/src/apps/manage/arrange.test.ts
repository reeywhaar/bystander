import { describe, expect, it } from "vitest";

import { dropFor, moveTo, slotFor, type Box } from "@app/apps/manage/arrange";

// Three tabs on one row and two on the row under it, each 100 wide and 30 tall.
const row = (top: number, lefts: number[]): Box[] =>
  lefts.map((left) => ({ left, right: left + 100, top, bottom: top + 30 }));
const strip = [...row(0, [0, 110, 220]), ...row(40, [0, 110])];

describe("slotFor", () => {
  it("counts the tabs on the pointer's row that it is past the middle of", () => {
    expect(slotFor(40, 15, strip)).toBe(0);
    expect(slotFor(60, 15, strip)).toBe(1);
    expect(slotFor(300, 15, strip)).toBe(3);
  });

  // The strip wraps, so a whole row above the pointer is behind it whatever the pointer's x.
  it("counts every tab on a row above, and none on a row below", () => {
    expect(slotFor(10, 55, strip)).toBe(3);
    expect(slotFor(170, 55, strip)).toBe(5);
    expect(slotFor(500, 15, strip)).toBe(3);
  });
});

describe("moveTo", () => {
  it("takes a tab out and puts it back where it is asked to go", () => {
    expect(moveTo(["a", "b", "c"], "a", 2)).toEqual(["b", "c", "a"]);
    expect(moveTo(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    expect(moveTo(["a", "b", "c"], "b", 1)).toEqual(["a", "b", "c"]);
  });

  it("keeps a slot past either end at that end", () => {
    expect(moveTo(["a", "b", "c"], "b", 9)).toEqual(["a", "c", "b"]);
    expect(moveTo(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
  });
});

describe("dropFor", () => {
  const order = ["a", "b", "c"];

  it("draws nothing where letting go would change nothing", () => {
    expect(dropFor(order, "b", order)).toBeNull();
  });

  // Before the tab it lands in front of, so a line at the start of a row is not drawn at the
  // end of the row above.
  it("goes before the tab it would land in front of", () => {
    expect(dropFor(order, "c", ["c", "a", "b"])).toEqual({
      id: "a",
      side: "before",
    });
    expect(dropFor(order, "a", ["b", "a", "c"])).toEqual({
      id: "c",
      side: "before",
    });
  });

  it("goes after the last tab for a drop at the very end", () => {
    expect(dropFor(order, "a", ["b", "c", "a"])).toEqual({
      id: "c",
      side: "after",
    });
  });
});
