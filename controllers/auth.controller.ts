import bcrypt from "bcryptjs";
import { randomUUID } from "crypto";
import type { Types } from "mongoose";

import asyncHandlerMiddlware from "../middleware/asynchandler.middleware";

import User from "../model/user.model";
import RefreshSession from "../model/refresh-session.model";

import ApiError from "../errors/api-error";

import sendEmail from "../services/send-email.service";
import {
  issueOtp,
  verifyOtp as verifyOtpService,
  consumeOtp,
} from "../services/otp.service";

import { successResponse } from "../utils/response";
import {
  createAuthTokens,
  REFRESH_SESSION_TTL_MS,
  verifyExpiredRefreshToken,
  verifyRefreshToken,
} from "../utils/create-auth-token";
import recordActivity from "../utils/record-activity";

import { OTP_PURPOSES } from "../config/otp.config";
import buildOtpEmail from "../utils/email-templates/otp-email";

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const PUBLIC_OTP_PURPOSES = [
  OTP_PURPOSES.REGISTER,
  OTP_PURPOSES.FORGOT_PASSWORD,
];
const AUTH_OTP_PURPOSES = [
  OTP_PURPOSES.CHANGE_PASSWORD,
  OTP_PURPOSES.DELETE_ACCOUNT,
  OTP_PURPOSES.CHANGE_EMAIL,
];

const createStoredRefreshSession = (
  userId: Types.ObjectId,
  sessionId: string,
  refreshTokenJti: string,
) =>
  RefreshSession.create({
    user: userId,
    sessionId,
    refreshTokenJti,
    expiresAt: new Date(Date.now() + REFRESH_SESSION_TTL_MS),
  });

//=======================================================

// ================================================================
// Helper: Create and send registration OTP
// ================================================================

const sendRegistrationOtp = async (user: any) => {
  let otp;

  // Generate and store OTP
  try {
    otp = await issueOtp(user.email, OTP_PURPOSES.REGISTER);
  } catch (error) {
    console.error("Registration OTP creation failed:", error.message);

    throw new ApiError(
      500,
      "Unable to generate registration OTP. Please try again later.",
    );
  }

  // Build OTP email
  const { subject, text, html } = buildOtpEmail({
    purpose: OTP_PURPOSES.REGISTER,
    name: user.name,
    otp,
  });

  // Send OTP email
  try {
    await sendEmail(user.email, subject, text, html);
  } catch (error) {
    console.error("Registration OTP email failed:", error.message);

    // Remove OTP because it was not delivered
    try {
      await consumeOtp(user.email, OTP_PURPOSES.REGISTER);
    } catch (cleanupError) {
      console.error("Registration OTP cleanup failed:", cleanupError.message);
    }

    throw new ApiError(
      500,
      "Unable to send registration OTP. Please try again later.",
    );
  }
};

/**
 * @route   POST /api/auth/register
 * @access  Public
 * @desc    Register a new user
 */
const registerUser = asyncHandlerMiddlware(async (req, res) => {
  const { name, email, password } = req.body;

  // Check if user already exists
  const existingUser = await User.findOne({ email }).lean();

  // ============================================================
  // Existing user
  // ============================================================

  if (existingUser) {
    // Verified user cannot register again
    if (existingUser.verified) {
      throw new ApiError(409, "User already exists.");
    }

    /*
     * User exists but is not verified.
     *
     * Treat this as restarting the registration process:
     * - Update name
     * - Update password
     * - Generate a fresh OTP
     * - Send the OTP
     */
    const updatedHashedPassword = await bcrypt.hash(password, 10);

    let updatedUser;

    try {
      updatedUser = await User.findByIdAndUpdate(
        existingUser._id,
        {
          $set: {
            name,
            password: updatedHashedPassword,
          },
        },
        {
          returnDocument: "after",
        },
      ).lean();
    } catch (error) {
      console.error("Unverified user update failed:", error.message);

      throw new ApiError(
        500,
        "Unable to continue registration. Please try again later.",
      );
    }

    if (!updatedUser) {
      throw new ApiError(404, "User not found.");
    }

    // Generate and send fresh registration OTP
    await sendRegistrationOtp(updatedUser);
    await recordActivity({
      actor: updatedUser,
      category: "auth",
      action: "auth.registration_started",
      summary: "Started account registration",
      resourceType: "user",
      resourceId: updatedUser._id,
    });

    return successResponse(res, {
      statusCode: 200,
      message:
        "Registration details updated. A fresh OTP has been sent to your email.",
      data: {
        _id: updatedUser._id,
        name: updatedUser.name,
        email: updatedUser.email,
        role: updatedUser.role,
        verified: updatedUser.verified,
        requiresOtpVerification: true,
      },
    });
  }

  // ============================================================
  // New user
  // ============================================================

  const hashedPassword = await bcrypt.hash(password, 10);

  let user;

  try {
    user = await User.create({
      name,
      email,
      password: hashedPassword,
      verified: false,
    });
  } catch (error) {
    console.error("User creation failed:", error.message);

    // Handle race condition caused by unique email index
    if (error.code === 11000) {
      throw new ApiError(409, "User already exists.");
    }

    throw new ApiError(
      500,
      "Unable to complete registration. Please try again later.",
    );
  }

  // ============================================================
  // Generate and send registration OTP
  // ============================================================

  try {
    await sendRegistrationOtp(user);
  } catch (error) {
    /*
     * OTP email is critical for registration.
     *
     * If the email cannot be sent, remove the newly
     * created user so registration does not remain
     * partially completed.
     */
    try {
      await user.deleteOne();
    } catch (rollbackError) {
      console.error(
        "Registration user rollback failed:",
        rollbackError.message,
      );
    }

    throw error;
  }

  await recordActivity({
    actor: user,
    category: "auth",
    action: "auth.registration_started",
    summary: "Started account registration",
    resourceType: "user",
    resourceId: user._id,
  });

  // ============================================================
  // Response
  // ============================================================

  return successResponse(res, {
    statusCode: 201,
    message: "Registration successful. Please check your email for the OTP.",
    data: {
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      verified: user.verified,
      requiresOtpVerification: true,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    },
  });
});

//=======================================================

/**
 * @route   POST /api/auth/login
 * @access  Public
 * @desc    Login user
 */
const loginUser = asyncHandlerMiddlware(async (req, res) => {
  const { email, password } = req.body;

  const user = await User.findOne({ email })
    .select("+password +refreshTokenVersion")
    .lean();

  if (!user) {
    throw new ApiError(401, "Invalid email or password.");
  }

  const isPasswordMatched = await bcrypt.compare(password, user.password);

  if (!isPasswordMatched) {
    throw new ApiError(401, "Invalid email or password.");
  }

  if (!user.verified) {
    throw new ApiError(403, "Please verify your email before logging in.");
  }

  const tokens = createAuthTokens(user._id);
  await createStoredRefreshSession(
    user._id,
    tokens.sessionId,
    tokens.refreshTokenJti,
  );
  await recordActivity({
    actor: user,
    category: "auth",
    action: "auth.login",
    summary: "Signed in",
    resourceType: "session",
    resourceId: tokens.sessionId,
  });

  return successResponse(res, {
    message: "Login successful.",
    data: {
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      verified: user.verified,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    },
  });
});

//=======================================================

/**
 * @route   POST /api/auth/refresh
 * @access  Public
 * @desc    Issue a new access and refresh token pair
 */
const refreshAuthToken = asyncHandlerMiddlware(async (req, res) => {
  const { refreshToken } = req.body;
  const decoded = verifyRefreshToken(refreshToken);
  const user = await User.findById(decoded.id)
    .select("+refreshTokenVersion")
    .lean();

  if (!user) {
    throw new ApiError(401, "Not authorized, user not found.");
  }

  if (!user.verified) {
    throw new ApiError(403, "Please verify your email before continuing.");
  }

  let tokens;
  if (typeof decoded.sid === "string" && typeof decoded.jti === "string") {
    tokens = createAuthTokens(user._id, decoded.sid);
    const rotatedSession = await RefreshSession.findOneAndUpdate(
      {
        user: user._id,
        sessionId: decoded.sid,
        refreshTokenJti: decoded.jti,
        expiresAt: { $gt: new Date() },
      },
      {
        $set: {
          refreshTokenJti: tokens.refreshTokenJti,
          expiresAt: new Date(Date.now() + REFRESH_SESSION_TTL_MS),
        },
      },
      { new: true },
    );

    if (!rotatedSession) {
      throw new ApiError(401, "Refresh token has already been used.");
    }
  } else {
    const migratedUser = await User.findOneAndUpdate(
      {
        _id: user._id,
        refreshTokenVersion: decoded.tokenVersion,
      },
      { $inc: { refreshTokenVersion: 1 } },
      { new: true },
    )
      .select("+refreshTokenVersion")
      .lean();

    if (!migratedUser) {
      throw new ApiError(401, "Refresh token has already been used.");
    }

    tokens = createAuthTokens(user._id);
    await createStoredRefreshSession(
      user._id,
      tokens.sessionId,
      tokens.refreshTokenJti,
    );
  }

  return successResponse(res, {
    message: "Token refreshed successfully.",
    data: {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    },
  });
});

const logoutUser = asyncHandlerMiddlware(async (req, res) => {
  const decoded = verifyRefreshToken(req.body.refreshToken);

  if (typeof decoded.sid === "string" && typeof decoded.jti === "string") {
    const session = await RefreshSession.findOneAndDelete({
      user: decoded.id,
      sessionId: decoded.sid,
      refreshTokenJti: decoded.jti,
      expiresAt: { $gt: new Date() },
    }).lean();

    if (session) {
      const user = await User.findById(decoded.id).lean();
      if (user) {
        await recordActivity({
          actor: user,
          category: "auth",
          action: "auth.logout",
          summary: "Signed out",
          resourceType: "session",
          resourceId: decoded.sid,
        });
      }
    }
  }

  return successResponse(res, { message: "Signed out successfully." });
});

const recordExpiredSession = asyncHandlerMiddlware(async (req, res) => {
  const decoded = verifyExpiredRefreshToken(req.body.refreshToken);
  const session = await RefreshSession.findOneAndDelete({
    user: decoded.id,
    sessionId: decoded.sid,
    refreshTokenJti: decoded.jti,
  }).lean();

  if (session) {
    const user = await User.findById(decoded.id).lean();
    if (user) {
      await recordActivity({
        actor: user,
        category: "auth",
        action: "auth.session_expired",
        summary: "Session expired",
        resourceType: "session",
        resourceId: decoded.sid,
      });
    }
  }

  return successResponse(res, { message: "Session expiry recorded." });
});

//=======================================================

/**
 * @route   POST /api/auth/change-password
 * @access  Private
 * @desc    Change the authenticated user's password
 */
const changePassword = asyncHandlerMiddlware(async (req, res) => {
  const { otp, newPassword } = req.body;

  const user = await User.findById(req.user._id).select(
    "+password +refreshTokenVersion",
  );

  if (!user) {
    throw new ApiError(404, "User not found.");
  }

  await verifyOtpService(user.email, otp, OTP_PURPOSES.CHANGE_PASSWORD);
  await consumeOtp(user.email, OTP_PURPOSES.CHANGE_PASSWORD);

  user.password = await bcrypt.hash(newPassword, 10);
  user.refreshTokenVersion += 1;
  await user.save();
  await RefreshSession.deleteMany({ user: user._id });
  await recordActivity({
    actor: user,
    category: "auth",
    action: "auth.password_changed",
    summary: "Changed account password",
    resourceType: "user",
    resourceId: user._id,
  });

  return successResponse(res, {
    message: "Password changed successfully.",
  });
});

const resetPassword = asyncHandlerMiddlware(async (req, res) => {
  const { email, otp, newPassword } = req.body;
  const user = await User.findOne({ email }).select(
    "+password +refreshTokenVersion",
  );

  if (!user) {
    throw new ApiError(404, "User not found.");
  }

  await verifyOtpService(email, otp, OTP_PURPOSES.FORGOT_PASSWORD);
  user.password = await bcrypt.hash(newPassword, 10);
  user.refreshTokenVersion += 1;
  await user.save();
  await RefreshSession.deleteMany({ user: user._id });
  await consumeOtp(email, OTP_PURPOSES.FORGOT_PASSWORD);
  await recordActivity({
    actor: user,
    category: "auth",
    action: "auth.password_reset",
    summary: "Reset account password",
    resourceType: "user",
    resourceId: user._id,
  });

  return successResponse(res, {
    message: "Password reset successfully.",
  });
});

//=======================================================

/**
 * @route   POST /api/auth/verify-otp || /api/auth/verify-auth-otp
 * @access  Public || Private
 * @desc    Verify OTP
 */
const verifyOtp = asyncHandlerMiddlware(async (req, res) => {
  const { otp, purpose } = req.body;

  const isAuthenticatedFlow = Boolean(req.user);
  const email = isAuthenticatedFlow ? req.user.email : req.body.email;

  if (!isAuthenticatedFlow && AUTH_OTP_PURPOSES.includes(purpose)) {
    throw new ApiError(403, "This OTP purpose requires authentication.");
  }

  if (isAuthenticatedFlow && PUBLIC_OTP_PURPOSES.includes(purpose)) {
    throw new ApiError(400, "Please use the public verify OTP endpoint.");
  }

  /*
   * Registration is currently the only flow that
   * completes authentication directly after OTP verification.
   */
  if (purpose === OTP_PURPOSES.REGISTER) {
    const user = await User.findOne({ email });

    if (!user) {
      throw new ApiError(404, "User not found.");
    }

    if (user.verified) {
      throw new ApiError(400, "User is already verified.");
    }

    await verifyOtpService(email, otp, OTP_PURPOSES.REGISTER);

    /*
     * Generate token before modifying user state.
     */
    const tokens = createAuthTokens(user._id);

    user.verified = true;
    await user.save();

    await consumeOtp(email, OTP_PURPOSES.REGISTER);
    await createStoredRefreshSession(
      user._id,
      tokens.sessionId,
      tokens.refreshTokenJti,
    );
    await recordActivity({
      actor: user,
      category: "auth",
      action: "auth.registration_completed",
      summary: "Completed account registration",
      resourceType: "user",
      resourceId: user._id,
    });

    return successResponse(res, {
      message: "OTP verified successfully.",
      data: {
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        verified: user.verified,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
    });
  }

  /*
   * The remaining OTP purposes are verified here,
   * but their business actions should be handled
   * explicitly by their respective flows.
   */
  await verifyOtpService(email, otp, purpose);

  if (
    purpose !== OTP_PURPOSES.CHANGE_PASSWORD &&
    purpose !== OTP_PURPOSES.FORGOT_PASSWORD
  ) {
    await consumeOtp(email, purpose);
  }

  return successResponse(res, {
    message: "OTP verified successfully.",
    data: {
      purpose,
    },
  });
});

//=======================================================

/**
 * @route   POST /api/auth/send-otp || /api/auth/send-auth-otp
 * @access  Public || Private
 * @desc    Issue/Resend OTP
 */
const sendOtp = asyncHandlerMiddlware(async (req, res) => {
  const { purpose } = req.body;

  const isAuthenticatedFlow = Boolean(req.user);
  const email = isAuthenticatedFlow ? req.user.email : req.body.email;

  if (!isAuthenticatedFlow && AUTH_OTP_PURPOSES.includes(purpose)) {
    throw new ApiError(403, "This OTP purpose requires authentication.");
  }

  if (isAuthenticatedFlow && PUBLIC_OTP_PURPOSES.includes(purpose)) {
    throw new ApiError(400, "Please use the public send OTP endpoint.");
  }

  const user = await User.findOne({ email }).lean();

  if (!user) {
    throw new ApiError(404, "User not found.");
  }

  /*
   * Registration OTP can only be issued
   * for an unverified user.
   */
  if (purpose === OTP_PURPOSES.REGISTER && user.verified) {
    throw new ApiError(400, "User is already verified.");
  }

  /*
   * Forgot-password OTP should only be issued
   * to a verified account.
   */
  if (purpose === OTP_PURPOSES.FORGOT_PASSWORD && !user.verified) {
    throw new ApiError(403, "Please verify your account first.");
  }

  let otp;

  try {
    otp = await issueOtp(email, purpose);
  } catch (error) {
    console.error("OTP creation failed:", error.message);

    throw new ApiError(500, "Unable to generate OTP. Please try again later.");
  }

  const { subject, text, html } = buildOtpEmail({
    purpose,
    name: user.name,
    otp,
  });

  try {
    await sendEmail(email, subject, text, html);
  } catch (error) {
    console.error("OTP email failed:", error.message);

    /*
     * Do not leave an OTP that the user never received.
     */
    await consumeOtp(email, purpose);

    throw new ApiError(500, "Unable to send OTP. Please try again later.");
  }

  return successResponse(res, {
    message: "OTP sent successfully.",
  });
});

//=======================================================

/**
 * @route   GET /api/auth/users
 * @access  Private/Admin
 * @desc    Get all users with pagination
 */
const getUsers = asyncHandlerMiddlware(async (req, res) => {
  const page = Math.max(parseInt(String(req.query.page), 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(String(req.query.limit), 10) || 20, 1), 100);
  const skip = (page - 1) * limit;
  const query = String(req.query.q || "").trim();
  const requestedSort = String(req.query.sort || "createdAt-desc");
  const sort = ({
    "name-asc": { name: 1 },
    "name-desc": { name: -1 },
    "email-asc": { email: 1 },
    "email-desc": { email: -1 },
    "role-asc": { role: 1 },
    "role-desc": { role: -1 },
    "verified-asc": { verified: 1 },
    "verified-desc": { verified: -1 },
    "createdAt-asc": { createdAt: 1 },
    "createdAt-desc": { createdAt: -1 },
  } as Record<string, Record<string, 1 | -1>>)[requestedSort] || { createdAt: -1 };
  const filter = query
    ? {
        $or: [
          { name: { $regex: escapeRegex(query), $options: "i" } },
          { email: { $regex: escapeRegex(query), $options: "i" } },
          { role: { $regex: escapeRegex(query), $options: "i" } },
        ],
      }
    : {};

  const [users, total] = await Promise.all([
    User.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    User.countDocuments(filter),
  ]);

  return successResponse(res, {
    message: "Users fetched successfully.",
    data: users,
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasNextPage: page * limit < total,
      hasPreviousPage: page > 1,
    },
  });
});

export {
  registerUser,
  loginUser,
  refreshAuthToken,
  logoutUser,
  recordExpiredSession,
  changePassword,
  resetPassword,
  verifyOtp,
  sendOtp,
  getUsers,
};
