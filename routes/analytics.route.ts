import express from "express";

import authMiddleware from "../middleware/auth.middleware";
import adminMiddleware from "../middleware/admin.middleware";
import { adminRateLimiter } from "../middleware/rateLimit.middleware";
import { getAnalytics } from "../controllers/analytics.controller";

const router = express.Router();

/**
 * Analytics Routes
 * Base Route: /api/analytics
 */

// Analytics (Admin)
router.get(
  "/",
  adminRateLimiter,
  authMiddleware,
  adminMiddleware,
  getAnalytics,
);

export default router;
