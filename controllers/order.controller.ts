import mongoose from "mongoose";

import Order from "../model/order.model";
import User from "../model/user.model";
import asyncHandlerMiddlware from "../middleware/asynchandler.middleware";
import ApiError from "../errors/api-error";
import { successResponse } from "../utils/response";
import sendEmail from "../services/send-email.service";
import {
  buildOrderCreatedEmail,
  buildOrderStatusEmail,
} from "../utils/email-templates/order-email";
import recordActivity from "../utils/record-activity";

/**
 * Send an email notification to the user when a new order is created.
 *
 * @param {Object} order - The order object containing order details.
 */
const sendOrderCreatedEmail = async (order: any) => {
  const payload = buildOrderCreatedEmail(order);
  const userEmail = payload.to;

  if (!userEmail) {
    return;
  }

  await sendEmail(userEmail, payload.subject, payload.text, payload.html);
};

/**
 * Send an email notification to the user when the order status is updated.
 *
 * @param {Object} order - The order object containing order details.
 */
const sendOrderStatusEmail = async (order: any) => {
  const payload = buildOrderStatusEmail(order);
  const userEmail = payload.to;

  if (!userEmail) {
    return;
  }

  await sendEmail(userEmail, payload.subject, payload.text, payload.html);
};

/**===========================================
 * @route   GET /api/orders
 * @access  Private/Admin
 * @desc    Get all orders with pagination
 *==========================================*/
const getOrders = asyncHandlerMiddlware(async (req, res) => {
  const page = Math.max(parseInt(String(req.query.page), 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(String(req.query.limit), 10) || 10, 1), 100);
  const skip = (page - 1) * limit;
  const queryText = String(req.query.q || "").trim();
  const requestedSort = String(req.query.sort || "createdAt-desc");
  const sort = ({
    "createdAt-asc": { createdAt: 1 },
    "createdAt-desc": { createdAt: -1 },
    "customer-asc": { "address.fullName": 1 },
    "customer-desc": { "address.fullName": -1 },
    "totalAmount-asc": { totalAmount: 1 },
    "totalAmount-desc": { totalAmount: -1 },
    "status-asc": { status: 1 },
    "status-desc": { status: -1 },
  } as Record<string, Record<string, 1 | -1>>)[requestedSort] || { createdAt: -1 };
  let filter = {};

  if (queryText) {
    const queryRegex = { $regex: queryText, $options: "i" };
    const matchingUsers = await User.find({
      $or: [{ name: queryRegex }, { email: queryRegex }],
    })
      .select("_id")
      .lean();
    const orderIdFilter = mongoose.Types.ObjectId.isValid(queryText)
      ? [{ _id: queryText }]
      : [];
    filter = {
      $or: [
        ...orderIdFilter,
        { user: { $in: matchingUsers.map((user) => user._id) } },
        { "address.fullName": queryRegex },
        { status: queryRegex },
        { paymentStatus: queryRegex },
      ],
    };
  }

  const [orders, total] = await Promise.all([
    Order.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .populate("user", "name email")
      .populate("items.product", "name imageUrl price")
      .lean(),
    Order.countDocuments(filter),
  ]);

  return successResponse(res, {
    message: "Orders fetched successfully.",
    data: orders,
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

/**=====================================
 * @route   GET /api/orders/myorders
 * @access  Private/User
 * @desc    Get current user's orders
 *=====================================*/
const getMyOrders = asyncHandlerMiddlware(async (req, res) => {
  const orders = await Order.find({ user: req.user._id })
    .sort({ createdAt: -1 })
    .populate("items.product", "name imageUrl price")
    .lean();

  return successResponse(res, {
    message: "Your orders fetched successfully.",
    data: orders,
  });
});

/**=============================
 * @route   POST /api/orders
 * @access  Private/User
 * @desc    Create a new order
 *=================================*/
const createOrder = asyncHandlerMiddlware(async (req, res) => {
  const { items, totalAmount, address, paymentId } = req.body;

  const order = await Order.create({
    user: req.user._id,
    items,
    totalAmount,
    address,
    paymentId,
  });

  const createdOrder = await Order.findById(order._id)
    .populate("user", "name email")
    .populate("items.product", "name imageUrl price")
    .lean();

  await recordActivity({
    actor: req.user,
    category: "commerce",
    action: "commerce.order_created",
    summary: "Created an order",
    resourceType: "order",
    resourceId: order._id,
  });

  sendOrderCreatedEmail(createdOrder).catch((error) => {
    console.error("Order created email failed:", error.message);
  });

  return successResponse(res, {
    statusCode: 201,
    message: "Order created successfully.",
    data: createdOrder,
  });
});

/**====================================
 * @route   PUT /api/orders/:id/status
 * @access  Private/Admin
 * @desc    Update order status
 *====================================*/
const updateOrderStatus = asyncHandlerMiddlware(async (req, res) => {
  const id = String(req.params.id);
  const { status } = req.body;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new ApiError(400, "Invalid order id.");
  }

  const order = await Order.findById(id);

  if (!order) {
    throw new ApiError(404, "Order not found.");
  }

  order.status = status;
  await order.save();
  await recordActivity({
    actor: req.user,
    category: "admin",
    action: "admin.order_status_updated",
    summary: `Updated order status to ${status}`,
    resourceType: "order",
    resourceId: order._id,
  });

  const updatedOrder = await Order.findById(order._id)
    .populate("user", "name email")
    .populate("items.product", "name imageUrl price")
    .lean();

  sendOrderStatusEmail(updatedOrder).catch((error) => {
    console.error("Order status email failed:", error.message);
  });

  return successResponse(res, {
    message: "Order status updated successfully.",
    data: updatedOrder,
  });
});

export {
  getOrders,
  getMyOrders,
  createOrder,
  updateOrderStatus,
};
