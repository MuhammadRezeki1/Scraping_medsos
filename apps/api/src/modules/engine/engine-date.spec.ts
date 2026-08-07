import { jakartaCalendarDate } from "./engine.service";

describe("engine date boundaries", () => {
  it("uses the Jakarta calendar day around the UTC date boundary", () => {
    expect(jakartaCalendarDate(new Date("2026-08-01T18:30:00.000Z"))).toBe("2026-08-02");
    expect(jakartaCalendarDate(new Date("2026-08-02T16:59:59.000Z"))).toBe("2026-08-02");
    expect(jakartaCalendarDate(new Date("2026-08-02T17:00:00.000Z"))).toBe("2026-08-03");
  });
});
