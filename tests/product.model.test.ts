import { describe, expect, it } from "vitest";

import Product from "../model/product.model";

const productFields = {
  name: "Test product",
  description: "Product used in model validation tests",
  price: 20,
  category: "Accessories",
  stock: 5,
};

describe("Product image URL validation", () => {
  it("accepts a valid HTTPS image URL", async () => {
    const product = new Product({
      ...productFields,
      imageUrl: "https://images.example.com/product.jpg",
    });

    await expect(product.validate()).resolves.toBeUndefined();
  });

  it("rejects malformed image URLs", async () => {
    const product = new Product({ ...productFields, imageUrl: "not-a-url" });

    await expect(product.validate()).rejects.toMatchObject({
      name: "ValidationError",
      errors: { imageUrl: expect.anything() },
    });
  });

  it("requires an image URL", async () => {
    const product = new Product(productFields);

    await expect(product.validate()).rejects.toMatchObject({
      name: "ValidationError",
      errors: { imageUrl: expect.anything() },
    });
  });
});
