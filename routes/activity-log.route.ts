import express from "express";

import authMiddleware from "../middleware/auth.middleware";
import adminMiddleware from "../middleware/admin.middleware";
import { adminRateLimiter } from "../middleware/rateLimit.middleware";
import { getActivityLogs } from "../controllers/activity-log.controller";

const router = express.Router();

router.get("/", adminRateLimiter, authMiddleware, adminMiddleware, getActivityLogs);

export default router;
