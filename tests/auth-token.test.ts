import jwt from "jsonwebtoken";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createAuthTokens,
  REFRESH_SESSION_TTL_MS,
  verifyExpiredRefreshToken,
  verifyRefreshToken,
} from "../utils/create-auth-token";

describe("session-bound auth tokens", () => {
  const originalNow = Date.now;

  beforeEach(() => {
    vi.stubEnv("JWT_SECRET", "access-secret-for-tests");
    vi.stubEnv("JWT_REFRESH_SECRET", "refresh-secret-for-tests");
  });

  afterEach(() => {
    Date.now = originalNow;
    vi.unstubAllEnvs();
  });

  it("binds each access and refresh token pair to its own session", () => {
    const first = createAuthTokens("user-id");
    const second = createAuthTokens("user-id");
    const access = jwt.decode(first.accessToken) as jwt.JwtPayload;
    const refresh = verifyRefreshToken(first.refreshToken);

    expect(first.sessionId).not.toBe(second.sessionId);
    expect(access).toMatchObject({
      id: "user-id",
      sid: first.sessionId,
      type: "access",
    });
    expect(refresh).toMatchObject({
      id: "user-id",
      sid: first.sessionId,
      jti: first.refreshTokenJti,
      type: "refresh",
    });
  });

  it("keeps refresh rotation in the same session while changing its token ID", () => {
    const first = createAuthTokens("user-id");
    const rotated = createAuthTokens("user-id", first.sessionId);
    const rotatedAccess = jwt.decode(rotated.accessToken) as jwt.JwtPayload;

    expect(rotated.sessionId).toBe(first.sessionId);
    expect(rotated.refreshTokenJti).not.toBe(first.refreshTokenJti);
    expect(rotatedAccess.sid).toBe(first.sessionId);
  });

  it("sets a 30-day server-side refresh-session lifetime", () => {
    expect(REFRESH_SESSION_TTL_MS).toBe(30 * 24 * 60 * 60 * 1000);
  });

  it("rejects access tokens when used as refresh tokens", () => {
    const tokens = createAuthTokens("user-id");

    expect(() => verifyRefreshToken(tokens.accessToken)).toThrow(
      "Invalid or expired refresh token.",
    );
  });

  it("accepts only genuinely expired, correctly signed session refresh tokens", () => {
    const tokens = createAuthTokens("user-id");
    const now = originalNow();
    expect(() => verifyExpiredRefreshToken(tokens.refreshToken)).toThrow(
      "Invalid or unexpired refresh token.",
    );
    Date.now = () => now + 31 * 24 * 60 * 60 * 1000;

    expect(verifyExpiredRefreshToken(tokens.refreshToken)).toMatchObject({
      id: "user-id",
      sid: tokens.sessionId,
      jti: tokens.refreshTokenJti,
    });
    expect(() => verifyExpiredRefreshToken("not-a-token")).toThrow(
      "Invalid or unexpired refresh token.",
    );
  });
});
