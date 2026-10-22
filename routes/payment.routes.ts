import express from "express";

import authMiddleware from "../middleware/auth.middleware";
import adminMiddleware from "../middleware/admin.middleware";
import { adminRateLimiter } from "../middleware/rateLimit.middleware";
import validationMiddleware from "../middleware/validation.middleware";
import {
  getPayments,
  createPayment,
  verifyPayment,
} from "../controllers/payment.controller";

import {
  createPaymentSchema,
  verifyPaymentSchema,
} from "../validation/payment.validation";

const router = express.Router();

/**
 * Payment Routes
 * Base Route: /api/payments
 */

// Get all payments (Admin)
router.get("/", adminRateLimiter, authMiddleware, adminMiddleware, getPayments);

// Create Razorpay order (User)
router.post(
  "/create-payment",
  authMiddleware,
  validationMiddleware(createPaymentSchema),
  createPayment,
);

// Verify Razorpay signature (User)
router.post(
  "/verify-payment",
  authMiddleware,
  validationMiddleware(verifyPaymentSchema),
  verifyPayment,
);

export default router;
