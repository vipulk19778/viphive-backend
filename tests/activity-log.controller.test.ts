import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  find: vi.fn(),
  countDocuments: vi.fn(),
  sort: vi.fn(),
  skip: vi.fn(),
  limit: vi.fn(),
  lean: vi.fn(),
}));

vi.mock("../model/activity-log.model", () => ({
  default: {
    find: mocks.find,
    countDocuments: mocks.countDocuments,
  },
}));

import { getActivityLogs } from "../controllers/activity-log.controller";

function invoke(query: Record<string, unknown> = {}) {
  return new Promise<{ statusCode: number; body?: any; error?: unknown }>(
    (resolve) => {
      const response = {
        statusCode: 200,
        status(statusCode: number) {
          this.statusCode = statusCode;
          return this;
        },
        json(body: unknown) {
          resolve({ statusCode: this.statusCode, body });
          return this;
        },
      };

      getActivityLogs(
        { query } as unknown as Request,
        response as unknown as Response,
        (error?: unknown) => resolve({ statusCode: 500, error }),
      );
    },
  );
}

describe("admin activity-log query", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const chain = {
      sort: mocks.sort,
      skip: mocks.skip,
      limit: mocks.limit,
      lean: mocks.lean,
    };
    mocks.sort.mockReturnValue(chain);
    mocks.skip.mockReturnValue(chain);
    mocks.limit.mockReturnValue(chain);
    mocks.find.mockReturnValue(chain);
    mocks.lean.mockResolvedValue([{ _id: "log-1", action: "auth.login" }]);
    mocks.countDocuments.mockResolvedValue(21);
  });

  it("returns descending paginated results with normalized page bounds", async () => {
    const response = await invoke({ page: "2", limit: "10" });

    expect(response.statusCode).toBe(200);
    expect(mocks.find).toHaveBeenCalledWith({});
    expect(mocks.sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(mocks.skip).toHaveBeenCalledWith(10);
    expect(mocks.limit).toHaveBeenCalledWith(10);
    expect(response.body).toMatchObject({
      data: [{ _id: "log-1" }],
      meta: { page: 2, limit: 10, total: 21, totalPages: 3 },
    });
  });

  it("filters by recognized category and escapes regex search input", async () => {
    const response = await invoke({
      category: "auth",
      q: "  user.*  ",
      limit: "500",
    });
    const filter = mocks.find.mock.calls[0][0];
    const searchRegex = filter.$or[0].actorName;

    expect(filter.category).toBe("auth");
    expect(searchRegex).toBeInstanceOf(RegExp);
    expect(searchRegex.source).toBe("user\\.\\*");
    expect(searchRegex.flags).toBe("i");
    expect(mocks.limit).toHaveBeenCalledWith(100);
    expect(response.body.meta.limit).toBe(100);
  });

  it("ignores unsupported category filters", async () => {
    await invoke({ category: "all" });

    expect(mocks.find).toHaveBeenCalledWith({});
  });
});
