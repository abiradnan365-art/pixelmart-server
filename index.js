import express from "express";
import cors from "cors";
import 'dotenv/config';
import { MongoClient, ObjectId } from 'mongodb';

const app = express(); 
const port = process.env.PORT || 5000;

app.use(express.json());
app.use(cors());

const client = new MongoClient(`mongodb://${process.env.DB_USER}:${process.env.DB_PASSWORD}@ac-zunyojn-shard-00-00.azn0teo.mongodb.net:27017,ac-zunyojn-shard-00-01.azn0teo.mongodb.net:27017,ac-zunyojn-shard-00-02.azn0teo.mongodb.net:27017/?ssl=true&replicaSet=atlas-ic6asq-shard-0&authSource=admin`);

export async function connectToMongoDB() {
  try {
    await client.connect();
    console.log("You successfully connected to MongoDB!");
    return client;
  } catch (err) {
    console.dir(err);
  }
}

const connectedClient = await connectToMongoDB();
const database = connectedClient.db("pixelmartdb");
const users = database.collection("user");
const products = database.collection("products");

const PRODUCT_CATEGORIES = [
  "UI Kits",
  "Templates",
  "Graphics",
  "E-books",
  "Source Code",
];

const ADMIN_PRODUCT_STATUS_FILTERS = ["pending", "approved", "rejected", "all"];
const ADMIN_PRODUCT_MUTATION_STATUSES = ["approved", "rejected"];

const PRODUCT_SORTS = {
  newest: { createdAt: -1, _id: -1 },
  "price-low": { price: 1, createdAt: -1, _id: -1 },
  "price-high": { price: -1, createdAt: -1, _id: -1 },
  popular: { totalSales: -1, createdAt: -1, _id: -1 },
};

const DEFAULT_PRODUCTS_LIMIT = 9;
const MAX_PRODUCTS_LIMIT = 100;

await Promise.all([
  products.createIndex({ category: 1 }),
  products.createIndex({ status: 1 }),
  products.createIndex({ createdAt: -1 }),
  products.createIndex({ totalSales: -1 }),
]);

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isValidHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function normalizeTags(tags) {
  if (Array.isArray(tags)) {
    return tags
      .filter((tag) => typeof tag === "string")
      .map((tag) => tag.trim())
      .filter(Boolean);
  }

  if (typeof tags === "string") {
    return tags
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean);
  }

  return [];
}

app.get("/", (req, res) => {
  res.send("Hello from the server!");
});

app.get("/api/home", async (req, res) => {
  try {
    const approvedMatch = { status: "approved" };
    const publicProductProjection = { downloadFileUrl: 0, downloadUrl: 0 };

    const [
      categories,
      featured,
      trending,
      topSellers,
      statsAgg,
      reviewCollections,
    ] = await Promise.all([
      products
        .aggregate([
          { $match: approvedMatch },
          { $group: { _id: "$category", count: { $sum: 1 } } },
          { $project: { _id: 0, category: "$_id", count: 1 } },
          { $sort: { count: -1, category: 1 } },
        ])
        .toArray(),
      products
        .find(approvedMatch, { projection: publicProductProjection })
        .sort({ featured: -1, createdAt: -1, _id: -1 })
        .limit(6)
        .toArray(),
      products
        .find(approvedMatch, { projection: publicProductProjection })
        .sort({ totalSales: -1, createdAt: -1, _id: -1 })
        .limit(6)
        .toArray(),
      products
        .aggregate([
          { $match: approvedMatch },
          {
            $group: {
              _id: { $ifNull: ["$sellerEmail", "$sellerName"] },
              sellerId: { $first: "$sellerId" },
              name: { $first: "$sellerName" },
              totalProducts: { $sum: 1 },
              totalSales: { $sum: { $ifNull: ["$totalSales", 0] } },
            },
          },
          {
            $project: {
              _id: 0,
              sellerId: 1,
              name: { $ifNull: ["$name", "PixelMart Seller"] },
              totalProducts: 1,
              totalSales: 1,
            },
          },
          { $sort: { totalSales: -1, totalProducts: -1, name: 1 } },
          { $limit: 6 },
        ])
        .toArray(),
      products
        .aggregate([
          { $match: approvedMatch },
          {
            $group: {
              _id: null,
              totalProducts: { $sum: 1 },
              totalSales: { $sum: { $ifNull: ["$totalSales", 0] } },
              sellers: {
                $addToSet: { $ifNull: ["$sellerEmail", "$sellerName"] },
              },
            },
          },
          {
            $project: {
              _id: 0,
              totalProducts: 1,
              totalSales: 1,
              totalSellers: { $size: "$sellers" },
            },
          },
        ])
        .toArray(),
      database.listCollections({ name: "reviews" }).toArray(),
    ]);

    const reviews =
      reviewCollections.length > 0
        ? await database
            .collection("reviews")
            .find({})
            .sort({ createdAt: -1, _id: -1 })
            .limit(6)
            .toArray()
        : [];

    const stats = statsAgg[0] ?? {
      totalProducts: 0,
      totalSellers: 0,
      totalSales: 0,
    };

    return res.status(200).json({
      categories,
      featured,
      trending,
      topSellers,
      stats,
      reviews,
    });
  } catch (error) {
    console.error("Failed to load homepage data:", error);
    return res.status(500).json({ message: "Failed to load homepage data." });
  }
});

app.get("/users", async (req, res) => {
  const cursor = users.find({});
  const result = await cursor.toArray();
  res.send(result);
});

app.get("/api/products", async (req, res) => {
  try {
    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";
    const rawCategory =
      typeof req.query.category === "string" ? req.query.category.trim() : "";
    const rawSort =
      typeof req.query.sort === "string"
        ? req.query.sort.trim().toLowerCase()
        : "newest";
    const rawPage =
      typeof req.query.page === "string"
        ? Number.parseInt(req.query.page, 10)
        : Number.NaN;
    const rawLimit =
      typeof req.query.limit === "string"
        ? Number.parseInt(req.query.limit, 10)
        : Number.NaN;

    const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
    const limit =
      Number.isInteger(rawLimit) && rawLimit > 0
        ? Math.min(rawLimit, MAX_PRODUCTS_LIMIT)
        : DEFAULT_PRODUCTS_LIMIT;
    const sort = Object.prototype.hasOwnProperty.call(PRODUCT_SORTS, rawSort)
      ? rawSort
      : "newest";

    const filter = { status: "approved" };

    if (rawCategory && rawCategory.toLowerCase() !== "all") {
      const canonicalCategory = PRODUCT_CATEGORIES.find(
        (category) => category.toLowerCase() === rawCategory.toLowerCase(),
      );
      filter.category = canonicalCategory ?? rawCategory;
    }

    if (search) {
      const searchPattern = new RegExp(escapeRegex(search), "i");
      filter.$or = [
        { title: searchPattern },
        { description: searchPattern },
        { tags: searchPattern },
      ];
    }

    const total = await products.countDocuments(filter);
    const totalPages = Math.ceil(total / limit);
    const productList = await products
      .find(filter, { projection: { downloadFileUrl: 0, downloadUrl: 0 } })
      .sort(PRODUCT_SORTS[sort])
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray();

    return res.status(200).json({
      data: productList,
      total,
      totalPages,
    });
  } catch (error) {
    console.error("Failed to load products:", error);
    return res.status(500).json({ message: "Failed to load products." });
  }
});

app.get("/api/products/mine", async (req, res) => {
  try {
    const rawEmail = req.query.email;
    const normalizedEmail =
      typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";

    if (!normalizedEmail) {
      return res.status(400).json({ message: "Seller email is required." });
    }

    const sellerProducts = await products
      .find({ sellerEmail: normalizedEmail })
      .sort({ createdAt: -1 })
      .toArray();

    return res.status(200).json(sellerProducts);
  } catch (error) {
    console.error("Failed to load seller products:", error);
    return res.status(500).json({ message: "Failed to load seller products." });
  }
});

app.get("/api/products/:id", async (req, res) => {
  try {
    const id = typeof req.params.id === "string" ? req.params.id.trim() : "";

    if (!ObjectId.isValid(id)) {
      return res.status(404).json({ message: "Product not found." });
    }

    const product = await products.findOne(
      { _id: new ObjectId(id), status: "approved" },
      { projection: { downloadFileUrl: 0, downloadUrl: 0 } },
    );

    if (!product) {
      return res.status(404).json({ message: "Product not found." });
    }

    return res.status(200).json(product);
  } catch (error) {
    console.error("Failed to load product details:", error);
    return res.status(500).json({ message: "Failed to load product details." });
  }
});

app.post("/api/products", async (req, res) => {
  try {
    const {
      title,
      description,
      category,
      price,
      image,
      downloadUrl,
      tags,
      sellerId,
      sellerName,
      sellerEmail,
    } = req.body ?? {};

    const normalizedTitle =
      typeof title === "string" ? title.trim() : "";
    const normalizedDescription =
      typeof description === "string" ? description.trim() : "";
    const normalizedCategory =
      typeof category === "string" ? category.trim() : "";
    const normalizedImage = typeof image === "string" ? image.trim() : "";
    const normalizedDownloadUrl =
      typeof downloadUrl === "string" ? downloadUrl.trim() : "";
    const normalizedSellerId =
      typeof sellerId === "string" ? sellerId.trim() : "";
    const normalizedSellerName =
      typeof sellerName === "string" ? sellerName.trim() : "";
    const normalizedSellerEmail =
      typeof sellerEmail === "string" ? sellerEmail.trim().toLowerCase() : "";
    const normalizedPrice =
      typeof price === "number" || typeof price === "string"
        ? Number(price)
        : Number.NaN;

    if (
      !normalizedTitle ||
      !normalizedDescription ||
      !normalizedCategory ||
      !normalizedImage ||
      !normalizedDownloadUrl ||
      !normalizedSellerId ||
      !normalizedSellerName ||
      !normalizedSellerEmail
    ) {
      return res.status(400).json({ message: "All required fields must be filled." });
    }

    if (!PRODUCT_CATEGORIES.includes(normalizedCategory)) {
      return res.status(400).json({ message: "Invalid product category." });
    }

    if (!Number.isFinite(normalizedPrice) || normalizedPrice <= 0) {
      return res.status(400).json({ message: "Price must be greater than 0." });
    }

    if (!isValidHttpUrl(normalizedImage)) {
      return res.status(400).json({ message: "Thumbnail image must be a valid URL." });
    }

    if (!isValidHttpUrl(normalizedDownloadUrl)) {
      return res.status(400).json({ message: "Download URL must be a valid URL." });
    }

    const seller = await users.findOne({ email: normalizedSellerEmail });

    if (!seller) {
      return res.status(403).json({ message: "Seller account not found." });
    }

    if (seller.role !== "seller") {
      return res.status(403).json({ message: "Only seller accounts can add products." });
    }

    if (String(seller._id) !== normalizedSellerId) {
      return res.status(403).json({ message: "Seller account mismatch." });
    }

    const product = {
      title: normalizedTitle,
      description: normalizedDescription,
      category: normalizedCategory,
      price: normalizedPrice,
      image: normalizedImage,
      downloadUrl: normalizedDownloadUrl,
      tags: normalizeTags(tags),
      sellerId: String(seller._id),
      sellerName: seller.name ?? normalizedSellerName,
      sellerEmail: seller.email ?? normalizedSellerEmail,
      status: "pending",
      totalSales: 0,
      rating: 0,
      createdAt: new Date(),
    };

    const result = await products.insertOne(product);

    return res.status(201).json({
      ...product,
      _id: result.insertedId,
    });
  } catch (error) {
    console.error("Failed to create product:", error);
    return res.status(500).json({ message: "Failed to create product." });
  }
});

async function requireAdminByEmail(rawEmail) {
  const normalizedEmail =
    typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";

  if (!normalizedEmail) {
    return null;
  }

  const account = await users.findOne({ email: normalizedEmail });

  if (!account || String(account.role || "").trim().toLowerCase() !== "admin") {
    return null;
  }

  return account;
}

app.get("/api/admin/products", async (req, res) => {
  try {
    const adminAccount = await requireAdminByEmail(req.query.email);
    if (!adminAccount) {
      return res.status(403).json({ message: "Admin access required." });
    }

    const rawStatus =
      typeof req.query.status === "string"
        ? req.query.status.trim().toLowerCase()
        : "all";
    const status = rawStatus || "all";

    if (!ADMIN_PRODUCT_STATUS_FILTERS.includes(status)) {
      return res.status(400).json({
        message: "Status must be one of: pending, approved, rejected, all.",
      });
    }

    const filter = status === "all" ? {} : { status };
    const adminProducts = await products
      .find(filter, { projection: { downloadFileUrl: 0, downloadUrl: 0 } })
      .sort({ createdAt: -1, _id: -1 })
      .toArray();

    return res.status(200).json(adminProducts);
  } catch (error) {
    console.error("Failed to load admin products:", error);
    return res.status(500).json({ message: "Failed to load admin products." });
  }
});

app.patch("/api/admin/products/:id/status", async (req, res) => {
  try {
    const { email, status } = req.body ?? {};
    const adminAccount = await requireAdminByEmail(email);
    if (!adminAccount) {
      return res.status(403).json({ message: "Admin access required." });
    }

    const normalizedStatus =
      typeof status === "string" ? status.trim().toLowerCase() : "";

    if (!ADMIN_PRODUCT_MUTATION_STATUSES.includes(normalizedStatus)) {
      return res.status(400).json({
        message: "Status must be 'approved' or 'rejected'.",
      });
    }

    const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!ObjectId.isValid(id)) {
      return res.status(404).json({ message: "Product not found." });
    }

    const updatedProduct = await products.findOneAndUpdate(
      { _id: new ObjectId(id) },
      { $set: { status: normalizedStatus, updatedAt: new Date() } },
      {
        returnDocument: "after",
        projection: { downloadFileUrl: 0, downloadUrl: 0 },
      },
    );

    if (!updatedProduct) {
      return res.status(404).json({ message: "Product not found." });
    }

    return res.status(200).json(updatedProduct);
  } catch (error) {
    console.error("Failed to update product status:", error);
    return res.status(500).json({ message: "Failed to update product status." });
  }
});

app.listen(port, () => {
  console.log(`Server is running on port ${port}`);
});