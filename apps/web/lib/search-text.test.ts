import { describe, expect, it } from "vitest";
import { matchesSearch } from "./search-text";

describe("matchesSearch", () => {
  it.each([
    ["María Núñez", "maria nunez"],
    ["Maria Nunez", "MARÍA"],
    ["Atención al cliente", " atencion "],
    ["Cafe\u0301", "café"],
    ["anything", "  "],
  ])("finds %j with %j", (text, query) => {
    expect(matchesSearch(text, query)).toBe(true);
  });

  it("still tells different words apart", () => {
    expect(matchesSearch("María", "mario")).toBe(false);
  });
});
