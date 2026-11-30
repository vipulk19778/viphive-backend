import jwt from "jsonwebtoken";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createAuthTokens,
  verifyRefreshToken,
} from "../utils/create-auth-token";

describe("session-bound auth tokens", () => {
  beforeEach(() => {
    vi.stubEnv("JWT_SECRET", "access-secret-for-tests");
    vi.stubEnv("JWT_REFRESH_SECRET", "refresh-secret-for-tests");
  });

  afterEach(() => {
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

  it("rejects access tokens when used as refresh tokens", () => {
    const tokens = createAuthTokens("user-id");

    expect(() => verifyRefreshToken(tokens.accessToken)).toThrow(
      "Invalid or expired refresh token.",
    );
  });
});
