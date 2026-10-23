import mongoose from "mongoose";

const productSchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, "Please add a name"] },
    description: { type: String, required: [true, "Please add a description"] },
    price: { type: Number, required: [true, "Please add a price"] },
    category: { type: String, required: [true, "Please add a category"] },
    stock: { type: Number, required: [true, "Please add a stock"] },
    imageUrl: {
      type: String,
      required: [true, "Please add an image"],
      trim: true,
      match: [/^https?:\/\/\S+$/i, "Please add a valid image URL"],
    },
    rating: { type: Number, default: 0 },
    numReviews: { type: Number, default: 0 },
  },
  { timestamps: true },
);

// Full-text search (weighted: name matters most)
productSchema.index(
  { name: "text", category: "text", description: "text" },
  { weights: { name: 10, category: 5, description: 1 }, name: "product_text" },
);

// Keyset pagination: every sortable field is paired with _id as a tiebreaker
productSchema.index({ name: 1, _id: 1 });
productSchema.index({ price: 1, _id: 1 });
productSchema.index({ rating: 1, _id: 1 });
productSchema.index({ stock: 1, _id: 1 });
productSchema.index({ category: 1, _id: 1 });

// Category filter combined with each sort
productSchema.index({ category: 1, name: 1, _id: 1 });
productSchema.index({ category: 1, price: 1, _id: 1 });
productSchema.index({ category: 1, rating: 1, _id: 1 });

const Product = mongoose.model("Product", productSchema);

export default Product;
