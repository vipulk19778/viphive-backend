import { randomUUID } from "crypto";
import jwt from "jsonwebtoken";
import ApiError from "../errors/api-error";

const ACCESS_TOKEN_EXPIRES_IN = "15m";
const REFRESH_TOKEN_EXPIRES_IN = "30d";
const REFRESH_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const JWT_ISSUER = "viphive-api";
const JWT_AUDIENCE = "viphive-client";

const createAuthTokens = (
  userId: unknown,
  sessionId: string = randomUUID(),
  refreshTokenJti: string = randomUUID(),
) => {
  try {
    const accessToken = jwt.sign(
      { id: userId, sid: sessionId, type: "access" },
      process.env.JWT_SECRET as string,
      {
        expiresIn: ACCESS_TOKEN_EXPIRES_IN,
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      },
    );
    const refreshToken = jwt.sign(
      { id: userId, sid: sessionId, jti: refreshTokenJti, type: "refresh" },
      process.env.JWT_REFRESH_SECRET as string,
      {
        expiresIn: REFRESH_TOKEN_EXPIRES_IN,
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      },
    );

    return { accessToken, refreshToken, sessionId, refreshTokenJti };
  } catch (error: any) {
    console.error("JWT generation failed:", error.message);

    throw new ApiError(
      500,
      "Unable to complete authentication. Please try again later.",
    );
  }
};

const verifyRefreshToken = (refreshToken: string) => {
  try {
    const decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET as string, {
      algorithms: ["HS256"],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }) as jwt.JwtPayload;

    const isSessionToken =
      typeof decoded.sid === "string" && typeof decoded.jti === "string";
    const isLegacyToken = Number.isInteger(decoded.tokenVersion) && decoded.tokenVersion >= 0;

    if (
      decoded.type !== "refresh" ||
      typeof decoded.id !== "string" ||
      (!isSessionToken && !isLegacyToken)
    ) {
      throw new Error("Invalid token type");
    }

    return decoded;
  } catch (error) {
    throw new ApiError(401, "Invalid or expired refresh token.");
  }
};

const verifyExpiredRefreshToken = (refreshToken: string) => {
  try {
    const decoded = jwt.verify(
      refreshToken,
      process.env.JWT_REFRESH_SECRET as string,
      {
        algorithms: ["HS256"],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
        ignoreExpiration: true,
      },
    ) as jwt.JwtPayload;

    if (
      decoded.type !== "refresh" ||
      typeof decoded.id !== "string" ||
      typeof decoded.sid !== "string" ||
      typeof decoded.jti !== "string" ||
      typeof decoded.exp !== "number" ||
      decoded.exp * 1000 > Date.now()
    ) {
      throw new Error("Refresh token has not expired");
    }

    return decoded;
  } catch {
    throw new ApiError(400, "Invalid or unexpired refresh token.");
  }
};

export {
  createAuthTokens,
  REFRESH_SESSION_TTL_MS,
  verifyExpiredRefreshToken,
  verifyRefreshToken,
};
