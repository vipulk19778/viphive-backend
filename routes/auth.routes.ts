import express from "express";

import authMiddleware from "../middleware/auth.middleware";
import adminMiddleware from "../middleware/admin.middleware";
import {
  adminRateLimiter,
  authRateLimiter,
  otpRateLimiter,
} from "../middleware/rateLimit.middleware";

import validationMiddleware from "../middleware/validation.middleware";
import {
  registerSchema,
  loginSchema,
  refreshTokenSchema,
  changePasswordSchema,
  resetPasswordSchema,
  verifyOtpPublicSchema,
  verifyOtpAuthSchema,
  sendOtpPublicSchema,
  sendOtpAuthSchema,
} from "../validation/auth.validation";

import {
  registerUser,
  loginUser,
  refreshAuthToken,
  logoutUser,
  recordExpiredSession,
  changePassword,
  resetPassword,
  getUsers,
  verifyOtp,
  sendOtp,
} from "../controllers/auth.controller";

const router = express.Router();

router.post(
  "/register",
  authRateLimiter,
  validationMiddleware(registerSchema),
  registerUser,
);
router.post(
  "/login",
  authRateLimiter,
  validationMiddleware(loginSchema),
  loginUser,
);
router.post(
  "/refresh",
  authRateLimiter,
  validationMiddleware(refreshTokenSchema),
  refreshAuthToken,
);
router.post(
  "/logout",
  validationMiddleware(refreshTokenSchema),
  logoutUser,
);
router.post(
  "/session-expired",
  validationMiddleware(refreshTokenSchema),
  recordExpiredSession,
);
router.post(
  "/change-password",
  authRateLimiter,
  authMiddleware,
  validationMiddleware(changePasswordSchema),
  changePassword,
);
router.post(
  "/reset-password",
  authRateLimiter,
  validationMiddleware(resetPasswordSchema),
  resetPassword,
);
router.post(
  "/verify-otp",
  otpRateLimiter,
  validationMiddleware(verifyOtpPublicSchema),
  verifyOtp,
);
router.post(
  "/send-otp",
  otpRateLimiter,
  validationMiddleware(sendOtpPublicSchema),
  sendOtp,
);
router.post(
  "/verify-auth-otp",
  otpRateLimiter,
  authMiddleware,
  validationMiddleware(verifyOtpAuthSchema),
  verifyOtp,
);
router.post(
  "/send-auth-otp",
  otpRateLimiter,
  authMiddleware,
  validationMiddleware(sendOtpAuthSchema),
  sendOtp,
);
router.get(
  "/users",
  adminRateLimiter,
  authMiddleware,
  adminMiddleware,
  getUsers,
);

export default router;
