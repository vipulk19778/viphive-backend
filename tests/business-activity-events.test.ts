import crypto from "crypto";
import type { Request, RequestHandler, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  productCreate: vi.fn(),
  orderCreate: vi.fn(),
  orderFindById: vi.fn(),
  orderFindOne: vi.fn(),
  orderUpdateOne: vi.fn(),
  populate: vi.fn(),
  lean: vi.fn(),
  save: vi.fn(),
  uploadImage: vi.fn(),
  recordActivity: vi.fn(),
}));

vi.mock("../model/product.model", () => ({
  default: { create: mocks.productCreate },
}));

vi.mock("../model/order.model", () => ({
  default: {
    create: mocks.orderCreate,
    findById: mocks.orderFindById,
    findOne: mocks.orderFindOne,
    updateOne: mocks.orderUpdateOne,
  },
}));

vi.mock("../services/cloudinary.service", () => ({
  uploadImage: mocks.uploadImage,
}));

vi.mock("../services/send-email.service", () => ({ default: vi.fn() }));
vi.mock("../utils/email-templates/order-email", () => ({
  buildOrderCreatedEmail: () => ({
    to: "test@example.com",
    subject: "Order received",
    text: "Order received",
    html: "<p>Order received</p>",
  }),
  buildOrderStatusEmail: () => ({
    to: "test@example.com",
    subject: "Order updated",
    text: "Order updated",
    html: "<p>Order updated</p>",
  }),
}));

vi.mock("../config/razorpay.config", () => ({
  razorpay: { orders: { create: vi.fn() } },
  razorpayKeyId: "test-key-id",
  razorpayKeySecret: "test-payment-secret",
}));

vi.mock("../utils/record-activity", () => ({
  default: mocks.recordActivity,
}));

import { createProduct } from "../controllers/product.controller";
import {
  createOrder,
  updateOrderStatus,
} from "../controllers/order.controller";
import { verifyPayment } from "../controllers/payment.controller";

const actor = {
  _id: "64b000000000000000000001",
  name: "Test Admin",
  email: "admin@example.com",
  role: "admin" as const,
};

function invoke(
  handler: RequestHandler,
  body: Record<string, unknown> = {},
  file?: Record<string, unknown>,
  params: Record<string, string> = {},
) {
  return new Promise<{ statusCode: number; body?: unknown; error?: unknown }>(
    (resolve) => {
      const response = {
        statusCode: 200,
        status(statusCode: number) {
          this.statusCode = statusCode;
          return this;
        },
        json(responseBody: unknown) {
          resolve({ statusCode: this.statusCode, body: responseBody });
          return this;
        },
      };

      handler(
        {
          body,
          query: {},
          params,
          user: actor,
          ...(file ? { file } : {}),
        } as Request,
        response as unknown as Response,
        (error?: unknown) => resolve({ statusCode: 500, error }),
      );
    },
  );
}

describe("business activity events", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.uploadImage.mockResolvedValue({
      secure_url: "https://images.example.com/product.jpg",
    });
    mocks.productCreate.mockResolvedValue({ _id: "product-1" });
    mocks.orderCreate.mockResolvedValue({ _id: "order-1" });
    const populatedOrder = { _id: "order-1", user: actor };
    const queryChain = {
      populate: mocks.populate,
      lean: mocks.lean,
    };
    mocks.populate.mockReturnValue(queryChain);
    mocks.orderFindById.mockReturnValue(queryChain);
    mocks.lean.mockResolvedValue(populatedOrder);
    mocks.orderFindOne.mockResolvedValue({
      _id: "order-1",
      save: mocks.save,
    });
    mocks.save.mockResolvedValue(undefined);
    mocks.recordActivity.mockResolvedValue(undefined);
  });

  it("records successful admin product creation without including uploaded data", async () => {
    const response = await invoke(
      createProduct,
      {
        name: "Sample product",
        description: "Test product",
        price: 25,
        category: "Accessories",
        stock: 3,
      },
      { path: "/tmp/image.jpg" },
    );

    expect(response.statusCode).toBe(201);
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        actor,
        category: "admin",
        action: "admin.product_created",
        resourceType: "product",
        resourceId: "product-1",
      }),
    );
    expect(mocks.recordActivity.mock.calls[0][0]).not.toHaveProperty("file");
  });

  it("records successful order creation as a commerce event", async () => {
    const response = await invoke(createOrder, {
      items: [],
      totalAmount: 25,
      address: {},
    });

    expect(response.statusCode).toBe(201);
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        actor,
        category: "commerce",
        action: "commerce.order_created",
        resourceType: "order",
        resourceId: "order-1",
      }),
    );
  });

  it("records admin order status changes as admin events", async () => {
    const orderId = "64b000000000000000000002";
    const order = { _id: orderId, status: "pending", save: mocks.save };
    const queryChain = {
      populate: mocks.populate,
      lean: mocks.lean,
    };
    mocks.orderFindById
      .mockReset()
      .mockResolvedValueOnce(order)
      .mockReturnValueOnce(queryChain);

    const response = await invoke(
      updateOrderStatus,
      { status: "shipped" },
      undefined,
      { id: orderId },
    );

    expect(response.statusCode).toBe(200);
    expect(order.status).toBe("shipped");
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "admin",
        action: "admin.order_status_updated",
        summary: "Updated order status to shipped",
        resourceId: orderId,
      }),
    );
  });

  it("records verified payment events using payment identifiers only", async () => {
    const paymentFields = {
      razorpay_order_id: "razorpay-order-1",
      razorpay_payment_id: "razorpay-payment-1",
      orderId: "order-1",
    };
    const signature = crypto
      .createHmac("sha256", "test-payment-secret")
      .update(
        `${paymentFields.razorpay_order_id}|${paymentFields.razorpay_payment_id}`,
      )
      .digest("hex");

    const response = await invoke(verifyPayment, {
      ...paymentFields,
      razorpay_signature: signature,
    });

    expect(response.statusCode).toBe(200);
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "commerce",
        action: "commerce.payment_verified",
        resourceType: "payment",
        resourceId: paymentFields.razorpay_payment_id,
      }),
    );
    expect(mocks.recordActivity.mock.calls[0][0]).not.toHaveProperty(
      "razorpay_signature",
    );
  });

  it("records failed payment verification before returning the error", async () => {
    const response = await invoke(verifyPayment, {
      razorpay_order_id: "razorpay-order-1",
      razorpay_payment_id: "razorpay-payment-1",
      razorpay_signature: "invalid-signature",
      orderId: "order-1",
    });

    expect(response.error).toMatchObject({ statusCode: 400 });
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "commerce",
        action: "commerce.payment_verification_failed",
        resourceId: "razorpay-payment-1",
      }),
    );
  });
});
