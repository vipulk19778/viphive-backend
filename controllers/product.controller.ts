import mongoose from "mongoose";

import Product from "../model/product.model";
import asyncHandlerMiddlware from "../middleware/asynchandler.middleware";
import { successResponse } from "../utils/response";
import ApiError from "../errors/api-error";
import { uploadImage } from "../services/cloudinary.service";

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const usableImageFilter = {
  imageUrl: {
    $type: "string",
    $regex: /^https?:\/\/\S+$/i,
  },
};

/**
 * @route   GET /api/products
 * @access  Public
 * @desc    Get all products with pagination
 */
const getProducts = asyncHandlerMiddlware(async (req, res) => {
  const page = Math.max(parseInt(String(req.query.page), 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(String(req.query.limit), 10) || 10, 1), 100);
  const skip = (page - 1) * limit;
  const query = String(req.query.q || "").trim();
  const category = String(req.query.category || "").trim();
  const requestedSort = String(req.query.sort || "name-asc");
  const sort = ({
    "name-asc": { name: 1 },
    "name-desc": { name: -1 },
    "category-asc": { category: 1, name: 1 },
    "category-desc": { category: -1, name: 1 },
    "price-asc": { price: 1, name: 1 },
    "price-desc": { price: -1, name: 1 },
    "stock-asc": { stock: 1, name: 1 },
    "stock-desc": { stock: -1, name: 1 },
  } as Record<string, Record<string, 1 | -1>>)[requestedSort] || { name: 1 };
  const filters: Record<string, any>[] = [];
  if (query) {
    filters.push({
      $or: [
        { name: { $regex: escapeRegex(query), $options: "i" } },
        { description: { $regex: escapeRegex(query), $options: "i" } },
        { category: { $regex: escapeRegex(query), $options: "i" } },
      ],
    });
  }
  if (category) {
    filters.push({
      category: { $regex: `^${escapeRegex(category)}$`, $options: "i" },
    });
  }
  filters.push(usableImageFilter);
  const filter = filters.length > 1 ? { $and: filters } : filters[0];

  const [products, total, categories] = await Promise.all([
    Product.find(
      filter,
      "name description price category stock imageUrl rating numReviews",
    )
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .lean(),
    Product.countDocuments(filter),
    Product.distinct("category", filter),
  ]);

  res.set("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");

  return successResponse(res, {
    message: "Products fetched successfully",
    data: products,
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasNextPage: page * limit < total,
      hasPreviousPage: page > 1,
      categories: categories.sort((first, second) =>
        first.localeCompare(second),
      ),
    },
  });
});

/**
 * @route   GET /api/products/:id
 * @access  Public
 * @desc    Get product by ID
 */
const getProductById = asyncHandlerMiddlware(async (req, res) => {
  const id = String(req.params.id);
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new ApiError(400, "Invalid product id.");
  }
  const product = await Product.findById(id).lean();

  if (!product) {
    throw new ApiError(404, "Product not found");
  }

  return successResponse(res, {
    message: "Product fetched successfully",
    data: product,
  });
});

/**
 * @route   POST /api/products
 * @access  Private/Admin
 * @desc    Create a new product
 */
const createProduct = asyncHandlerMiddlware(async (req, res) => {
  const { name, description, price, category, stock } = req.body;

  if (!req.file) {
    throw new ApiError(400, "Product image is required.");
  }

  const result = await uploadImage(req.file.path);

  const product = await Product.create({
    name,
    description,
    price,
    category,
    stock,
    imageUrl: result.secure_url,
  });

  return successResponse(res, {
    statusCode: 201,
    message: "Product created successfully.",
    data: product,
  });
});

/**
 * @route   PUT /api/products/:id
 * @access  Private/Admin
 * @desc    Update an existing product
 */
const updateProduct = asyncHandlerMiddlware(async (req, res) => {
  const id = String(req.params.id);
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new ApiError(400, "Invalid product id.");
  }

  const { name, description, price, category, stock } = req.body;

  const product = await Product.findById(id);

  if (!product) {
    throw new ApiError(404, "Product not found.");
  }

  if (req.file) {
    const result = await uploadImage(req.file.path);
    product.imageUrl = result.secure_url;
  }

  product.name = name ?? product.name;
  product.description = description ?? product.description;
  product.price = price ?? product.price;
  product.category = category ?? product.category;
  product.stock = stock ?? product.stock;

  const updatedProduct = await product.save();

  return successResponse(res, {
    message: "Product updated successfully.",
    data: updatedProduct,
  });
});

/**
 * @route   DELETE /api/products/:id
 * @access  Private/Admin
 * @desc    Delete a product
 */
const deleteProduct = asyncHandlerMiddlware(async (req, res) => {
  const id = String(req.params.id);
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new ApiError(400, "Invalid product id.");
  }
  const product = await Product.findById(id);

  if (!product) {
    throw new ApiError(404, "Product not found.");
  }

  await product.deleteOne();

  return successResponse(res, {
    message: "Product deleted successfully.",
  });
});

export {
  getProducts,
  getProductById,
  createProduct,
  updateProduct,
  deleteProduct,
};
