import type { NextFunction, Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findById: vi.fn(),
  exists: vi.fn(),
}));

vi.mock("../model/user.model", () => ({
  default: { findById: mocks.findById },
}));

vi.mock("../model/refresh-session.model", () => ({
  default: { exists: mocks.exists },
}));

import authMiddleware from "../middleware/auth.middleware";
import { createAuthTokens } from "../utils/create-auth-token";

function invoke(authorization?: string) {
  const request = {
    headers: authorization ? { authorization } : {},
  } as Request;

  return new Promise<{ request: Request; error?: unknown }>((resolve) => {
    authMiddleware(
      request,
      {} as Response,
      ((error?: unknown) => resolve({ request, error })) as NextFunction,
    );
  });
}

describe("session-bound access-token middleware", () => {
  beforeEach(() => {
    vi.stubEnv("JWT_SECRET", "access-secret-for-tests");
    vi.stubEnv("JWT_REFRESH_SECRET", "refresh-secret-for-tests");
    mocks.findById.mockReturnValue({
      lean: vi.fn().mockResolvedValue({
        _id: "user-id",
        verified: true,
        role: "user",
      }),
    });
    mocks.exists.mockResolvedValue({ _id: "active-session" });
  });

  it("accepts an access token only when its session is active", async () => {
    const tokens = createAuthTokens("user-id");
    const { request, error } = await invoke(`Bearer ${tokens.accessToken}`);

    expect(error).toBeUndefined();
    expect(request.sessionId).toBe(tokens.sessionId);
    expect(request.user).toMatchObject({ _id: "user-id", verified: true });
    expect(mocks.exists).toHaveBeenCalledWith(
      expect.objectContaining({
        user: "user-id",
        sessionId: tokens.sessionId,
        expiresAt: expect.objectContaining({ $gt: expect.any(Date) }),
      }),
    );
  });

  it("rejects a validly signed token when its session has been revoked", async () => {
    mocks.exists.mockResolvedValue(null);
    const tokens = createAuthTokens("user-id");
    const { error } = await invoke(`Bearer ${tokens.accessToken}`);

    expect(error).toMatchObject({ statusCode: 401 });
    expect(mocks.exists).toHaveBeenCalledTimes(1);
  });

  it("rejects missing bearer credentials before querying the session", async () => {
    const { error } = await invoke();

    expect(error).toMatchObject({ statusCode: 401 });
    expect(mocks.findById).not.toHaveBeenCalled();
    expect(mocks.exists).not.toHaveBeenCalled();
  });
});
