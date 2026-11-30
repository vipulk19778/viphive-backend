import { describe, expect, it } from "vitest";

import ActivityLog from "../model/activity-log.model";
import RefreshSession from "../model/refresh-session.model";

describe("activity and refresh-session schemas", () => {
  it("requires actor, event, and category details for an activity record", async () => {
    const log = new ActivityLog({});

    await expect(log.validate()).rejects.toMatchObject({
      name: "ValidationError",
      errors: expect.objectContaining({
        actorId: expect.anything(),
        actorName: expect.anything(),
        actorEmail: expect.anything(),
        actorRole: expect.anything(),
        category: expect.anything(),
        action: expect.anything(),
        summary: expect.anything(),
      }),
    });
  });

  it("accepts only supported categories and omits token-shaped fields", async () => {
    const log = new ActivityLog({
      actorId: "64b000000000000000000001",
      actorName: "Test User",
      actorEmail: "test@example.com",
      actorRole: "user",
      category: "auth",
      action: "auth.login",
      summary: "Signed in",
      accessToken: "must-not-be-persisted",
      refreshToken: "must-not-be-persisted",
    });

    await expect(log.validate()).resolves.toBeUndefined();
    expect(log.toObject()).not.toHaveProperty("accessToken");
    expect(log.toObject()).not.toHaveProperty("refreshToken");

    const invalidLog = new ActivityLog({ ...log.toObject(), category: "other" });
    await expect(invalidLog.validate()).rejects.toMatchObject({
      name: "ValidationError",
      errors: { category: expect.anything() },
    });
  });

  it("expires audit records after one year and refresh sessions at their expiry", () => {
    const auditIndexes = ActivityLog.schema.indexes();
    const activityTtl = auditIndexes.find(
      ([index]) => index.createdAt === 1,
    );
    const sessionTtl = RefreshSession.schema
      .indexes()
      .find(([index]) => index.expiresAt === 1);

    expect(activityTtl?.[1].expireAfterSeconds).toBe(365 * 24 * 60 * 60);
    expect(sessionTtl?.[1].expireAfterSeconds).toBe(0);
  });
});
