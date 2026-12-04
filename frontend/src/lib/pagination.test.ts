import { describe, expect, it } from "vitest";
import { pageWindow } from "./pagination";

describe("pageWindow", () => {
  it("页数少时全部列出", () => {
    expect(pageWindow(1, 1)).toEqual([1]);
    expect(pageWindow(3, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it("页数多时两端固定 + 当前页邻域", () => {
    expect(pageWindow(10, 20)).toEqual([1, "ellipsis", 9, 10, 11, "ellipsis", 20]);
  });

  it("靠近开头不收窄左端", () => {
    expect(pageWindow(2, 20)).toEqual([1, 2, 3, "ellipsis", 20]);
  });

  it("靠近末尾不收窄右端", () => {
    expect(pageWindow(19, 20)).toEqual([1, "ellipsis", 18, 19, 20]);
  });

  it("页数为 0 时返回空", () => {
    expect(pageWindow(1, 0)).toEqual([]);
  });
});
