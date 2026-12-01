import { describe, expect, it } from "vitest";

import { estimateWaitMinutes, isValidServiceMinutes } from "./queue-estimate";

describe("QueueCast wait estimates", () => {
  it("uses the guide's baseline formula for 20 people, 5 minutes, and 2 counters", () => {
    expect(estimateWaitMinutes(20, 5, 2)).toBe(50);
  });

  it("does not divide by zero when every counter is paused", () => {
    expect(estimateWaitMinutes(20, 5, 0)).toBeNull();
  });
});

describe("QueueCast service-time setting", () => {
  it("accepts whole-minute values from 1 through 120", () => {
    expect(isValidServiceMinutes(1)).toBe(true);
    expect(isValidServiceMinutes(120)).toBe(true);
  });

  it("rejects values outside the supported whole-minute range", () => {
    expect(isValidServiceMinutes(0)).toBe(false);
    expect(isValidServiceMinutes(121)).toBe(false);
    expect(isValidServiceMinutes(5.5)).toBe(false);
  });
});