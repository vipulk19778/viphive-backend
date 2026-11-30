import jwt from "jsonwebtoken";

import User from "../model/user.model";
import RefreshSession from "../model/refresh-session.model";
import ApiError from "../errors/api-error";

import asyncHandlerMiddlware from "./asynchandler.middleware";

//=======================================================
// Authentication Middleware
//=======================================================

const authMiddleware = asyncHandlerMiddlware(async (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new ApiError(401, "Not authorized, no token provided");
  }

  const token = authHeader.split(" ")[1];

  const decoded = jwt.verify(token, process.env.JWT_SECRET as string, {
    algorithms: ["HS256"],
    issuer: "viphive-api",
    audience: "viphive-client",
  }) as jwt.JwtPayload;

  if (
    decoded.type !== "access" ||
    typeof decoded.id !== "string" ||
    typeof decoded.sid !== "string"
  ) {
    throw new ApiError(401, "Not authorized, invalid access token.");
  }

  const user = await User.findById(decoded.id).lean();

  if (!user) {
    throw new ApiError(401, "Not authorized, user not found");
  }

  if (!user.verified) {
    throw new ApiError(403, "Please verify your email before continuing.");
  }

  const activeSession = await RefreshSession.exists({
    user: user._id,
    sessionId: decoded.sid,
    expiresAt: { $gt: new Date() },
  });

  if (!activeSession) {
    throw new ApiError(401, "Not authorized, session expired.");
  }

  req.user = user;
  req.sessionId = decoded.sid;

  next();
});

export default authMiddleware;
