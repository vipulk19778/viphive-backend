// =============================== Import Dependencies ================================
import dotenv from "dotenv";
dotenv.config(); // load env variables

import configureConsole from "./config/console.config";
configureConsole();

import validateEnv from "./config/validate-env.config";
validateEnv();

import express from "express";
import cors from "cors";
import helmet from "helmet";

import connectDB from "./config/db.config";

import errorHandlerMiddleware from "./middleware/error.middleware";

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
const corsOrigin = process.env.CORS_ORIGIN?.replace(/\/+$/, "");

app.use(helmet());

app.use(
  cors({
    origin: corsOrigin,
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: true }));

app.get("/", (req, res) => {
  res.redirect("/api/health");
});
app.get("/api", (req, res) => {
  res.redirect("/api/health");
});

app.get("/api/health", (req, res) => {
  res.send("VIPHive Backend is working properly!");
});

if (process.env.VERCEL) {
  app.use(async (req, res, next) => {
    try {
      await connectDB();
      next();
    } catch (error) {
      next(error);
    }
  });
}

//======================Import Routes =========================

import authRouter from "./routes/auth.routes";
import productRouter from "./routes/product.routes";
import orderRouter from "./routes/order.routes";
import paymentRouter from "./routes/payment.routes";
import analyticsRouter from "./routes/analytics.route";
import activityLogRouter from "./routes/activity-log.route";
import { globalRateLimiter } from "./middleware/rateLimit.middleware";

//======================Routes ==================================

// Global rate limiting
app.use(globalRateLimiter);

/**
 * @route GET /api/auth
 * @description auth routes
 */
app.use("/api/auth", authRouter);

/**
 * @route GET /api/products
 * @description product routes
 */
app.use("/api/products", productRouter);

/**
 * @route GET /api/payments
 * @description payment routes
 */
app.use("/api/payments", paymentRouter);

/**
 * @route GET /api/orders
 * @description order routes
 */
app.use("/api/orders", orderRouter);

/**
 * @route GET /api/analytics
 * @description analytics routes
 */
app.use("/api/analytics", analyticsRouter);

/**
 * @route GET /api/activity-logs
 * @description Admin activity logs
 */
app.use("/api/activity-logs", activityLogRouter);

//======================= Global Middleware ========================

/**
 * Global Error Handler (Always Last)
 */
app.use(errorHandlerMiddleware); // it tells express to use the errorHandler middleware

//==================== Start Server =====================
const PORT = process.env.PORT || 8000;

const startServer = async () => {
  try {
    await connectDB();

    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Application startup failed:", (error as Error).message);
    process.exit(1);
  }
};

if (require.main === module) {
  startServer();
}

export default app;
