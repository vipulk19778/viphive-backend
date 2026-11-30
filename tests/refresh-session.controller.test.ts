import type { Request, RequestHandler, Response } from "express";
import jwt from "jsonwebtoken";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findById: vi.fn(),
  findOne: vi.fn(),
  findOneAndUpdateUser: vi.fn(),
  findOneAndUpdate: vi.fn(),
  findOneAndDelete: vi.fn(),
  create: vi.fn(),
  deleteMany: vi.fn(),
  lean: vi.fn(),
  recordActivity: vi.fn(),
}));

vi.mock("../model/user.model", () => ({
  default: {
    findById: mocks.findById,
    findOne: mocks.findOne,
    findOneAndUpdate: mocks.findOneAndUpdateUser,
  },
}));

vi.mock("../model/refresh-session.model", () => ({
  default: {
    findOneAndUpdate: mocks.findOneAndUpdate,
    findOneAndDelete: mocks.findOneAndDelete,
    create: mocks.create,
    deleteMany: mocks.deleteMany,
  },
}));

vi.mock("bcryptjs", () => ({
  default: {
    compare: vi.fn().mockResolvedValue(true),
    hash: vi.fn().mockResolvedValue("hashed-password"),
  },
}));

vi.mock("../utils/record-activity", () => ({
  default: mocks.recordActivity,
}));

vi.mock("../services/send-email.service", () => ({ default: vi.fn() }));
vi.mock("../services/otp.service", () => ({
  issueOtp: vi.fn(),
  verifyOtp: vi.fn(),
  consumeOtp: vi.fn(),
}));

import { refreshAuthToken } from "../controllers/auth.controller";
import {
  changePassword,
  loginUser,
  logoutUser,
  recordExpiredSession,
  resetPassword,
  verifyOtp as verifyOtpController,
} from "../controllers/auth.controller";
import { OTP_PURPOSES } from "../config/otp.config";
import { createAuthTokens } from "../utils/create-auth-token";

function invoke(
  handler: RequestHandler,
  body: Record<string, unknown> = {},
  actor?: Record<string, unknown>,
): Promise<{ statusCode: number; body?: unknown; error?: unknown }> {
  return new Promise((resolve) => {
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

    handler(
      { body, query: {}, ...(actor ? { user: actor } : {}) } as Request,
      response as unknown as Response,
      (error?: unknown) => resolve({ statusCode: 500, error }),
    );
  });
}

describe("refresh-session rotation", () => {
  const user = {
    _id: "user-id",
    name: "Test User",
    email: "test@example.com",
    role: "user",
    verified: true,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("JWT_SECRET", "access-secret-for-tests");
    vi.stubEnv("JWT_REFRESH_SECRET", "refresh-secret-for-tests");
    mocks.findById.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue(user),
    });
    mocks.findOneAndUpdate.mockResolvedValue({ sessionId: "active-session" });
    mocks.findOneAndDelete.mockReturnValue({
      lean: vi.fn().mockResolvedValue({ sessionId: "active-session" }),
    });
    mocks.create.mockResolvedValue({ sessionId: "active-session" });
    mocks.deleteMany.mockResolvedValue({ deletedCount: 2 });
    mocks.recordActivity.mockResolvedValue(undefined);
  });

  it("rotates only the matching device session and returns its successor token", async () => {
    const tokens = createAuthTokens("user-id");
    const response = await invoke(refreshAuthToken, {
      refreshToken: tokens.refreshToken,
    });
    const body = response.body as {
      data: { accessToken: string; refreshToken: string };
    };

    expect(response.statusCode).toBe(200);
    expect(mocks.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        user: "user-id",
        sessionId: tokens.sessionId,
        refreshTokenJti: tokens.refreshTokenJti,
        expiresAt: expect.objectContaining({ $gt: expect.any(Date) }),
      }),
      expect.objectContaining({
        $set: expect.objectContaining({
          refreshTokenJti: expect.any(String),
          expiresAt: expect.any(Date),
        }),
      }),
      { new: true },
    );
    expect(jwtPayload(body.data.accessToken)).toMatchObject({
      id: "user-id",
      sid: tokens.sessionId,
      type: "access",
    });
  });

  it("rejects reuse after that session token has already rotated", async () => {
    mocks.findOneAndUpdate.mockResolvedValue(null);
    const tokens = createAuthTokens("user-id");
    const response = await invoke(refreshAuthToken, {
      refreshToken: tokens.refreshToken,
    });

    expect(response.error).toMatchObject({
      statusCode: 401,
      message: "Refresh token has already been used.",
    });
  });

  it("does not rotate any other session for the same account", async () => {
    const firstSession = createAuthTokens("user-id");
    const secondSession = createAuthTokens("user-id");

    await invoke(refreshAuthToken, { refreshToken: firstSession.refreshToken });

    expect(mocks.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.findOneAndUpdate.mock.calls[0][0]).toMatchObject({
      sessionId: firstSession.sessionId,
    });
    expect(mocks.findOneAndUpdate.mock.calls[0][0].sessionId).not.toBe(
      secondSession.sessionId,
    );
  });

  it("migrates a valid legacy refresh token into an independent session", async () => {
    mocks.findOneAndUpdateUser.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue(user),
    });
    const legacyRefreshToken = jwt.sign(
      { id: user._id, type: "refresh", tokenVersion: 0 },
      "refresh-secret-for-tests",
      {
        expiresIn: "30d",
        issuer: "viphive-api",
        audience: "viphive-client",
      },
    );

    const response = await invoke(refreshAuthToken, {
      refreshToken: legacyRefreshToken,
    });

    expect(response.statusCode).toBe(200);
    expect(mocks.findOneAndUpdateUser).toHaveBeenCalledWith(
      { _id: user._id, refreshTokenVersion: 0 },
      { $inc: { refreshTokenVersion: 1 } },
      { new: true },
    );
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ user: user._id }),
    );
  });

  it("revokes only the session associated with the logout refresh token", async () => {
    const tokens = createAuthTokens("user-id");
    const response = await invoke(logoutUser, {
      refreshToken: tokens.refreshToken,
    });

    expect(response.statusCode).toBe(200);
    expect(mocks.findOneAndDelete).toHaveBeenCalledWith(
      expect.objectContaining({
        user: "user-id",
        sessionId: tokens.sessionId,
        refreshTokenJti: tokens.refreshTokenJti,
      }),
    );
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "auth",
        action: "auth.logout",
        resourceId: tokens.sessionId,
      }),
    );
  });

  it("records an expired session without accepting an unexpired token", async () => {
    const expiredRefreshToken = jwt.sign(
      {
        id: user._id,
        sid: "expired-session",
        jti: "expired-token-id",
        type: "refresh",
      },
      "refresh-secret-for-tests",
      {
        expiresIn: -1,
        issuer: "viphive-api",
        audience: "viphive-client",
      },
    );

    const response = await invoke(recordExpiredSession, {
      refreshToken: expiredRefreshToken,
    });

    expect(response.statusCode).toBe(200);
    expect(mocks.findOneAndDelete).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: "expired-session",
        refreshTokenJti: "expired-token-id",
      }),
    );
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "auth.session_expired",
        category: "auth",
        resourceId: "expired-session",
      }),
    );
  });

  it("creates a per-device session and records activity after successful login", async () => {
    mocks.findOne.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue({ ...user, password: "hashed-password" }),
    });

    const response = await invoke(loginUser, {
      email: user.email,
      password: "correct-password",
    });
    const body = response.body as {
      data: { accessToken: string; refreshToken: string };
    };

    expect(response.statusCode).toBe(200);
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        user: user._id,
        sessionId: expect.any(String),
        refreshTokenJti: expect.any(String),
        expiresAt: expect.any(Date),
      }),
    );
    expect(body.data.accessToken).toBeTruthy();
    expect(body.data.refreshToken).toBeTruthy();
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: expect.objectContaining({ email: user.email }),
        action: "auth.login",
        category: "auth",
      }),
    );
  });

  it("revokes all active device sessions after a password change", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const passwordUser = { ...user, password: "old-hash", save };
    mocks.findById.mockReturnValue({
      select: vi.fn().mockResolvedValue(passwordUser),
    });

    const response = await invoke(
      changePassword,
      { otp: "123456", newPassword: "new-password" },
      user,
    );

    expect(response.statusCode).toBe(200);
    expect(save).toHaveBeenCalledOnce();
    expect(mocks.deleteMany).toHaveBeenCalledWith({ user: user._id });
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "auth.password_changed",
        category: "auth",
      }),
    );
  });

  it("revokes all active device sessions after a password reset", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    mocks.findOne.mockReturnValue({
      select: vi.fn().mockResolvedValue({ ...user, password: "old-hash", save }),
    });

    const response = await invoke(resetPassword, {
      email: user.email,
      otp: "123456",
      newPassword: "new-password",
    });

    expect(response.statusCode).toBe(200);
    expect(mocks.deleteMany).toHaveBeenCalledWith({ user: user._id });
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({ action: "auth.password_reset" }),
    );
  });

  it("creates a refresh session and records registration completion after OTP verification", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    mocks.findOne.mockResolvedValue({ ...user, verified: false, save });

    const response = await invoke(verifyOtpController, {
      email: user.email,
      otp: "123456",
      purpose: OTP_PURPOSES.REGISTER,
    });

    expect(response.statusCode).toBe(200);
    expect(save).toHaveBeenCalledOnce();
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        user: user._id,
        sessionId: expect.any(String),
        refreshTokenJti: expect.any(String),
      }),
    );
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "auth.registration_completed",
        category: "auth",
      }),
    );
  });
});

function jwtPayload(token: string) {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
}
