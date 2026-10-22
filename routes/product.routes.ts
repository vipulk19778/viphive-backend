import express, { type NextFunction, type Request, type Response } from "express";
import fs from "fs";
import multer from "multer";
import path from "path";

import authMiddleware from "../middleware/auth.middleware";
import adminMiddleware from "../middleware/admin.middleware";
import { adminRateLimiter } from "../middleware/rateLimit.middleware";
const uploadDirectory = process.env.VERCEL
  ? "/tmp/viphive-uploads"
  : path.resolve(__dirname, "../uploads");

fs.mkdirSync(uploadDirectory, { recursive: true });

const upload = multer({ dest: uploadDirectory });

import validationMiddleware from "../middleware/validation.middleware";
import {
  createProductSchema,
  updateProductSchema,
} from "../validation/product.validation";

import {
  getProducts,
  getProductById,
  createProduct,
  updateProduct,
  deleteProduct,
} from "../controllers/product.controller";

const router = express.Router();

const validateProductUpdate = (req: Request, res: Response, next: NextFunction) => {
  const hasUploadedImage = Boolean(req.file);
  const hasBodyFields = Object.keys(req.body ?? {}).length > 0;

  if (hasUploadedImage && !hasBodyFields) {
    return next();
  }

  return validationMiddleware(updateProductSchema)(req, res, next);
};

/**
 * Product Routes
 * Base Route: /api/products
 */

// Get all products (Public) | Create a new product (Admin)
router
  .route("/")
  .get(getProducts)
  .post(
    adminRateLimiter,
    authMiddleware,
    adminMiddleware,
    upload.single("image"),
    validationMiddleware(createProductSchema),
    createProduct,
  );

// Get by ID (Public) | Update or Delete a product by ID (Admin)
router
  .route("/:id")
  .get(getProductById)
  .put(
    adminRateLimiter,
    authMiddleware,
    adminMiddleware,
    upload.single("image"),
    validateProductUpdate,
    updateProduct,
  )
  .delete(adminRateLimiter, authMiddleware, adminMiddleware, deleteProduct);

export default router;
