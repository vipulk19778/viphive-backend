import express from "express";

import authMiddleware from "../middleware/auth.middleware";
import adminMiddleware from "../middleware/admin.middleware";
import { adminRateLimiter } from "../middleware/rateLimit.middleware";
import validationMiddleware from "../middleware/validation.middleware";

import {
  getOrders,
  getMyOrders,
  createOrder,
  updateOrderStatus,
} from "../controllers/order.controller";
import {
  createOrderSchema,
  updateOrderStatusSchema,
} from "../validation/order.validation";

const router = express.Router();

/**
 * Order Routes
 * Base Route: /api/orders
 */

// Get all orders (Admin) | Create a new order (User)
router
  .route("/")
  .get(adminRateLimiter, authMiddleware, adminMiddleware, getOrders)
  .post(authMiddleware, validationMiddleware(createOrderSchema), createOrder);

// Get my orders(User)
router.route("/my-orders").get(authMiddleware, getMyOrders);

// Update order status by ID (Admin only)
router
  .route("/:id/status")
  .put(
    adminRateLimiter,
    authMiddleware,
    adminMiddleware,
    validationMiddleware(updateOrderStatusSchema),
    updateOrderStatus,
  );

export default router;
