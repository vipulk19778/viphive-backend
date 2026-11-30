import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ create: vi.fn() }));

vi.mock("../model/activity-log.model", () => ({
  default: { create: mocks.create },
}));

import recordActivity from "../utils/record-activity";

describe("recordActivity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.create.mockResolvedValue({});
  });

  it("stores actor and event metadata without accepting arbitrary token fields", async () => {
    const actor = {
      _id: "64b000000000000000000001",
      name: "Test User",
      email: "test@example.com",
      role: "user" as const,
      accessToken: "secret-access-token",
      refreshToken: "secret-refresh-token",
    };

    await recordActivity({
      actor,
      category: "commerce",
      action: "commerce.order_created",
      summary: "Created an order",
      resourceType: "order",
      resourceId: "order-123",
    });

    expect(mocks.create).toHaveBeenCalledWith({
      actorId: actor._id,
      actorName: actor.name,
      actorEmail: actor.email,
      actorRole: "user",
      category: "commerce",
      action: "commerce.order_created",
      summary: "Created an order",
      resourceType: "order",
      resourceId: "order-123",
    });
    const savedRecord = mocks.create.mock.calls[0][0];
    expect(savedRecord).not.toHaveProperty("accessToken");
    expect(savedRecord).not.toHaveProperty("refreshToken");
  });

  it("omits resource fields when no resource was supplied", async () => {
    await recordActivity({
      actor: {
        _id: "64b000000000000000000001",
        name: "Test User",
        email: "test@example.com",
        role: "admin",
      },
      category: "auth",
      action: "auth.logout",
      summary: "Signed out",
    });

    expect(mocks.create.mock.calls[0][0]).not.toHaveProperty("resourceId");
    expect(mocks.create.mock.calls[0][0]).not.toHaveProperty("resourceType");
  });
});
