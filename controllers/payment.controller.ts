import crypto from "crypto";
import mongoose from "mongoose";

import Order from "../model/order.model";
import asyncHandlerMiddlware from "../middleware/asynchandler.middleware";
import ApiError from "../errors/api-error";
import { successResponse } from "../utils/response";
import { PAYMENT_STATUSES } from "../config/payment.config";
import {
  razorpay,
  razorpayKeyId,
  razorpayKeySecret,
} from "../config/razorpay.config";
import recordActivity from "../utils/record-activity";

/**
 * @route   GET /api/payments
 * @access  Private/Admin
 * @desc    Get payment-related order records
 */
const getPayments = asyncHandlerMiddlware(async (req, res) => {
  const page = Math.max(parseInt(String(req.query.page), 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(String(req.query.limit), 10) || 10, 1), 100);
  const skip = (page - 1) * limit;
  const queryText = String(req.query.q || "").trim();
  const requestedSort = String(req.query.sort || "createdAt-desc");
  const sort = ({
    "createdAt-asc": { createdAt: 1 },
    "createdAt-desc": { createdAt: -1 },
    "paymentId-asc": { paymentId: 1 },
    "paymentId-desc": { paymentId: -1 },
    "totalAmount-asc": { totalAmount: 1 },
    "totalAmount-desc": { totalAmount: -1 },
  } as Record<string, Record<string, 1 | -1>>)[requestedSort] || { createdAt: -1 };

  const query = {
    paymentStatus: {
      $in: [
        PAYMENT_STATUSES.CREATED,
        PAYMENT_STATUSES.VERIFIED,
        PAYMENT_STATUSES.FAILED,
      ],
    },
  };
  const filter = queryText
    ? {
        $and: [
          query,
          {
            $or: [
              ...(mongoose.Types.ObjectId.isValid(queryText)
                ? [{ _id: queryText }]
                : []),
              { paymentId: { $regex: queryText, $options: "i" } },
              { razorpayOrderId: { $regex: queryText, $options: "i" } },
              { paymentStatus: { $regex: queryText, $options: "i" } },
              { "address.fullName": { $regex: queryText, $options: "i" } },
            ],
          },
        ],
      }
    : query;

  const [payments, total] = await Promise.all([
    Order.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .populate("user", "name email")
      .lean(),
    Order.countDocuments(filter),
  ]);

  return successResponse(res, {
    message: "Payments fetched successfully.",
    data: payments,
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

/**
 * @route   POST /api/payments/create-payment
 * @access  Private/User
 * @desc    Create Razorpay order
 */
const createPayment = asyncHandlerMiddlware(async (req, res) => {
  const { amount, currency = "INR", receipt, notes, orderId } = req.body;

  const amountInPaise = Math.round(Number(amount) * 100);

  if (!Number.isFinite(amountInPaise) || amountInPaise <= 0) {
    throw new ApiError(400, "Amount must be a valid positive value.");
  }

  let razorpayOrder;

  try {
    razorpayOrder = await razorpay.orders.create({
      amount: amountInPaise,
      currency,
      receipt: receipt || `rcpt_${Date.now()}`,
      notes: {
        userId: req.user._id.toString(),
        ...(orderId ? { orderId } : {}),
        ...(notes || {}),
      },
    });
  } catch (error) {
    if (error.statusCode === 401 || error.status === 401) {
      throw new ApiError(
        502,
        "Razorpay credentials were rejected. Please update RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.",
      );
    }

    throw error;
  }

  if (orderId) {
    if (!mongoose.Types.ObjectId.isValid(orderId)) {
      throw new ApiError(400, "Invalid order id.");
    }

    const order = await Order.findOne({ _id: orderId, user: req.user._id });

    if (!order) {
      throw new ApiError(404, "Order not found.");
    }

    order.razorpayOrderId = razorpayOrder.id;
    order.paymentStatus = PAYMENT_STATUSES.CREATED;
    order.paymentFailedAt = null;
    await order.save();
  }

  await recordActivity({
    actor: req.user,
    category: "commerce",
    action: "commerce.payment_created",
    summary: "Created a payment request",
    resourceType: "payment",
    resourceId: orderId || razorpayOrder.id,
  });

  return successResponse(res, {
    statusCode: 201,
    message: "Payment order created successfully.",
    data: {
      keyId: razorpayKeyId,
      orderId: razorpayOrder.id,
      amount: razorpayOrder.amount,
      currency: razorpayOrder.currency,
      receipt: razorpayOrder.receipt,
      status: razorpayOrder.status,
      notes: razorpayOrder.notes,
      createdAt: razorpayOrder.created_at,
    },
  });
});

/**
 * @route   POST /api/payments/verify-payment
 * @access  Private/User
 * @desc    Verify Razorpay payment signature
 */
const verifyPayment = asyncHandlerMiddlware(async (req, res) => {
  const {
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature,
    orderId,
  } = req.body;

  const hmac = crypto.createHmac("sha256", razorpayKeySecret);
  hmac.update(`${razorpay_order_id}|${razorpay_payment_id}`);
  const digest = hmac.digest("hex");

  if (digest !== razorpay_signature) {
    if (orderId && mongoose.Types.ObjectId.isValid(orderId)) {
      await Order.updateOne(
        { _id: orderId, user: req.user._id },
        {
          $set: {
            paymentStatus: PAYMENT_STATUSES.FAILED,
            paymentFailedAt: new Date(),
          },
        },
      );
    }

    await recordActivity({
      actor: req.user,
      category: "commerce",
      action: "commerce.payment_verification_failed",
      summary: "Payment verification failed",
      resourceType: "payment",
      resourceId: razorpay_payment_id,
    });

    throw new ApiError(400, "Payment verification failed.");
  }

  const orderQuery = orderId
    ? { _id: orderId, user: req.user._id }
    : { razorpayOrderId: razorpay_order_id, user: req.user._id };

  const order = await Order.findOne(orderQuery);

  if (order) {
    order.razorpayOrderId = razorpay_order_id;
    order.paymentId = razorpay_payment_id;
    order.paymentStatus = PAYMENT_STATUSES.VERIFIED;
    order.paymentVerifiedAt = new Date();
    order.paymentFailedAt = null;
    await order.save();
  }

  await recordActivity({
    actor: req.user,
    category: "commerce",
    action: "commerce.payment_verified",
    summary: "Verified a payment",
    resourceType: "payment",
    resourceId: razorpay_payment_id,
  });

  return successResponse(res, {
    message: "Payment verified successfully.",
    data: {
      verified: true,
      orderLinked: Boolean(order),
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    },
  });
});

export {
  getPayments,
  createPayment,
  verifyPayment,
};
