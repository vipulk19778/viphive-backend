import mongoose from "mongoose";

import Product from "../model/product.model";
import asyncHandlerMiddlware from "../middleware/asynchandler.middleware";
import { successResponse } from "../utils/response";
import ApiError from "../errors/api-error";
import { uploadImage } from "../services/cloudinary.service";
import recordActivity from "../utils/record-activity";

type SortConfig = { field: string; direction: 1 | -1 };

// Every sort is a single field plus _id as a tiebreaker, so it can be
// paginated with a cursor and served by an index.
const DEFAULT_SORT: SortConfig = { field: "name", direction: 1 };
const SORTS: Record<string, SortConfig> = {
  featured: DEFAULT_SORT,
  "name-asc": DEFAULT_SORT,
  "name-desc": { field: "name", direction: -1 },
  "category-asc": { field: "category", direction: 1 },
  "category-desc": { field: "category", direction: -1 },
  "price-asc": { field: "price", direction: 1 },
  "price-desc": { field: "price", direction: -1 },
  "price-low": { field: "price", direction: 1 },
  "price-high": { field: "price", direction: -1 },
  "stock-asc": { field: "stock", direction: 1 },
  "stock-desc": { field: "stock", direction: -1 },
  rating: { field: "rating", direction: -1 },
  "rating-asc": { field: "rating", direction: 1 },
  "rating-desc": { field: "rating", direction: -1 },
};

const CATEGORIES_TTL_MS = 5 * 60 * 1000;
let categoriesCache: { value: string[]; expiresAt: number } | null = null;

const invalidateCategoriesCache = () => {
  categoriesCache = null;
};

const getCategories = async () => {
  if (categoriesCache && categoriesCache.expiresAt > Date.now()) {
    return categoriesCache.value;
  }

  const categories = (await Product.distinct("category")) as string[];
  const value = categories.sort((first, second) =>
    first.localeCompare(second),
  );
  categoriesCache = { value, expiresAt: Date.now() + CATEGORIES_TTL_MS };

  return value;
};

const encodeCursor = (value: string | number, id: unknown) =>
  Buffer.from(JSON.stringify({ v: value, id: String(id) })).toString(
    "base64url",
  );

const decodeCursor = (cursor: string) => {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString());

    if (
      (typeof parsed?.v === "string" || typeof parsed?.v === "number") &&
      typeof parsed?.id === "string" &&
      mongoose.Types.ObjectId.isValid(parsed.id)
    ) {
      return { value: parsed.v as string | number, id: parsed.id as string };
    }
  } catch {
    // fall through to the error below
  }

  throw new ApiError(400, "Invalid pagination cursor.");
};

/**
 * @route   GET /api/products
 * @access  Public
 * @desc    Get products. Supports cursor pagination (`cursor`) for infinite
 *          lists and page pagination (`page`) for admin tables.
 *          `total` and `categories` are only returned when no cursor is sent.
 */
const getProducts = asyncHandlerMiddlware(async (req, res) => {
  const limit = Math.min(
    Math.max(parseInt(String(req.query.limit), 10) || 10, 1),
    100,
  );
  const cursorParam = String(req.query.cursor || "");
  const page = cursorParam
    ? 1
    : Math.max(parseInt(String(req.query.page), 10) || 1, 1);
  const query = String(req.query.q || "")
    .trim()
    .slice(0, 100);
  const category = String(req.query.category || "").trim();
  const { field, direction } =
    SORTS[String(req.query.sort || "featured")] ?? DEFAULT_SORT;

  const filter: Record<string, any> = {};
  if (query) filter.$text = { $search: query };
  if (category) filter.category = category;

  const findFilter: Record<string, any> = { ...filter };
  if (cursorParam) {
    const cursor = decodeCursor(cursorParam);
    const operator = direction === 1 ? "$gt" : "$lt";
    const cursorId = new mongoose.Types.ObjectId(cursor.id);

    findFilter.$or = [
      { [field]: { [operator]: cursor.value } },
      { [field]: cursor.value, _id: { [operator]: cursorId } },
    ];
  }

  const isFirstRequest = !cursorParam;

  const [fetched, total, categories] = await Promise.all([
    Product.find(
      findFilter,
      "name description price category stock imageUrl rating numReviews",
    )
      .sort({ [field]: direction, _id: direction })
      .skip(cursorParam ? 0 : (page - 1) * limit)
      .limit(limit + 1) // one extra row tells us whether another page exists
      .lean(),
    isFirstRequest ? Product.countDocuments(filter) : undefined,
    isFirstRequest ? getCategories() : undefined,
  ]);

  const hasNextPage = fetched.length > limit;
  const products = hasNextPage ? fetched.slice(0, limit) : fetched;
  const lastProduct = products.at(-1) as Record<string, any> | undefined;

  res.set("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");

  return successResponse(res, {
    message: "Products fetched successfully",
    data: products,
    meta: {
      limit,
      hasNextPage,
      nextCursor:
        hasNextPage && lastProduct
          ? encodeCursor(lastProduct[field], lastProduct._id)
          : null,
      ...(!cursorParam && {
        page,
        hasPreviousPage: page > 1,
      }),
      ...(total !== undefined && {
        total,
        totalPages: Math.ceil(total / limit),
      }),
      ...(categories && { categories }),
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
  invalidateCategoriesCache();
  await recordActivity({
    actor: req.user,
    category: "admin",
    action: "admin.product_created",
    summary: "Created a product",
    resourceType: "product",
    resourceId: product._id,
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
  invalidateCategoriesCache();
  await recordActivity({
    actor: req.user,
    category: "admin",
    action: "admin.product_updated",
    summary: "Updated a product",
    resourceType: "product",
    resourceId: updatedProduct._id,
  });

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
  invalidateCategoriesCache();
  await recordActivity({
    actor: req.user,
    category: "admin",
    action: "admin.product_deleted",
    summary: "Deleted a product",
    resourceType: "product",
    resourceId: product._id,
  });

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
