import express from "express";
import cors from "cors";
import 'dotenv/config';
import { MongoClient, ObjectId } from 'mongodb';
import Stripe from "stripe";
import { GoogleGenAI } from "@google/genai";
import { createRemoteJWKSet, jwtVerify } from "jose";

const app = express(); 
const port = process.env.PORT || 5000;
const CLIENT_URL = (process.env.CLIENT_URL || "http://localhost:3000").replace(/\/+$/, "");
const ALLOWED_ORIGINS = [...new Set([CLIENT_URL, "http://localhost:3000"])];
const JWKS = createRemoteJWKSet(new URL(`${CLIENT_URL}/api/auth/jwks`));
const stripe = process.env.STRIPE_SECRET_KEY
  ? new Stripe(process.env.STRIPE_SECRET_KEY)
  : null;

  const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
  : null;

app.use(express.json());
app.use(cors({ origin: ALLOWED_ORIGINS }));

async function verifyJWT(req, res, next) {
  const authorization =
    typeof req.headers.authorization === "string"
      ? req.headers.authorization.trim()
      : "";
  const match = /^Bearer\s+(.+)$/i.exec(authorization);

  if (!match) {
    return res.status(401).json({ message: "Authentication required." });
  }

  try {
    const { payload } = await jwtVerify(match[1].trim(), JWKS, {
      issuer: CLIENT_URL,
      audience: CLIENT_URL,
    });

    const tokenEmail =
      typeof payload.email === "string"
        ? payload.email.trim().toLowerCase()
        : "";
    const tokenRole =
      typeof payload.role === "string" && payload.role.trim()
        ? payload.role.trim().toLowerCase()
        : "buyer";

    if (typeof payload.sub !== "string" || !payload.sub || !tokenEmail) {
      return res.status(401).json({ message: "Invalid access token." });
    }

    req.user = {
      id: payload.sub,
      email: tokenEmail,
      role: tokenRole,
    };

    return next();
  } catch (error) {
    return res.status(401).json({ message: "Invalid or expired token." });
  }
}

function requireRole(...roles) {
  const allowedRoles = roles.map((role) => String(role).trim().toLowerCase());
  const roleLabel = allowedRoles.length === 1 ? allowedRoles[0] : "";

  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required." });
    }

    const currentRole = String(req.user.role || "").trim().toLowerCase();
    if (!allowedRoles.includes(currentRole)) {
      const capitalized = roleLabel
        ? roleLabel.charAt(0).toUpperCase() + roleLabel.slice(1)
        : "";
      return res.status(403).json({
        message: capitalized
          ? `${capitalized} access required.`
          : "You do not have permission to access this resource.",
      });
    }

    return next();
  };
}

const mongoGlobal = globalThis;
const client =
  mongoGlobal.__pixelmartMongoClient ??
  new MongoClient(`mongodb://${process.env.DB_USER}:${process.env.DB_PASSWORD}@ac-zunyojn-shard-00-00.azn0teo.mongodb.net:27017,ac-zunyojn-shard-00-01.azn0teo.mongodb.net:27017,ac-zunyojn-shard-00-02.azn0teo.mongodb.net:27017/?ssl=true&replicaSet=atlas-ic6asq-shard-0&authSource=admin`);
mongoGlobal.__pixelmartMongoClient = client;

export async function connectToMongoDB() {
  if (!mongoGlobal.__pixelmartMongoConnection) {
    mongoGlobal.__pixelmartMongoConnection = (async () => {
      try {
        await client.connect();
        console.log("You successfully connected to MongoDB!");
        return client;
      } catch (err) {
        mongoGlobal.__pixelmartMongoConnection = null;
        console.error("Failed to connect to MongoDB:", err?.message || err);
        throw err;
      }
    })();
  }

  return mongoGlobal.__pixelmartMongoConnection;
}

const database = client.db("pixelmartdb");
const users = database.collection("user");
const products = database.collection("products");
const orders = database.collection("orders");
const payments = database.collection("payments");
const reviews = database.collection("reviews");
const sellerApplications = database.collection("sellerApplications");

const PRODUCT_CATEGORIES = [
  "UI Kits",
  "Templates",
  "Graphics",
  "E-books",
  "Source Code",
];

const ADMIN_PRODUCT_STATUS_FILTERS = ["pending", "approved", "rejected", "all"];
const ADMIN_PRODUCT_MUTATION_STATUSES = ["approved", "rejected"];
const ADMIN_USER_ROLE_FILTERS = ["buyer", "seller", "admin", "all"];
const ADMIN_USER_MUTATION_ROLES = ["buyer", "seller"];
const ADMIN_REVIEW_RATING_FILTERS = ["1", "2", "3", "4", "5", "all"];

const PRODUCT_SORTS = {
  newest: { createdAt: -1, _id: -1 },
  "price-low": { price: 1, createdAt: -1, _id: -1 },
  "price-high": { price: -1, createdAt: -1, _id: -1 },
  popular: { totalSales: -1, createdAt: -1, _id: -1 },
};

const DEFAULT_PRODUCTS_LIMIT = 9;
const MAX_PRODUCTS_LIMIT = 100;
const DEFAULT_ADMIN_RECORDS_LIMIT = 10;
const MAX_ADMIN_RECORDS_LIMIT = 100;
const DEFAULT_ADMIN_REVENUE_CHART_DAYS = 30;
const MAX_ADMIN_REVENUE_CHART_DAYS = 365;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

let databaseReadyPromise = mongoGlobal.__pixelmartDatabaseReadyPromise ?? null;

async function ensureDatabaseReady() {
  if (!databaseReadyPromise) {
    databaseReadyPromise = (async () => {
      await connectToMongoDB();
      await Promise.all([
        products.createIndex({ category: 1 }),
        products.createIndex({ status: 1 }),
        products.createIndex({ createdAt: -1 }),
        products.createIndex({ totalSales: -1 }),
        products.createIndex({ sellerEmail: 1, status: 1 }),
        products.createIndex({ status: 1, featured: -1, createdAt: -1 }),
        orders.createIndex({ stripeSessionId: 1 }, { unique: true, sparse: true }),
        orders.createIndex({ buyerEmail: 1, productId: 1 }),
        orders.createIndex({ buyerEmail: 1, status: 1, createdAt: -1 }),
        orders.createIndex({ sellerEmail: 1, status: 1, createdAt: -1 }),
        orders.createIndex({ status: 1, createdAt: -1 }),
        orders.createIndex({ createdAt: -1 }),
        payments.createIndex({ stripeSessionId: 1 }, { unique: true, sparse: true }),
        payments.createIndex({ status: 1, createdAt: -1 }),
        payments.createIndex({ buyerEmail: 1, createdAt: -1 }),
        payments.createIndex({ sellerEmail: 1, createdAt: -1 }),
        users.createIndex({ createdAt: -1 }),
        users.createIndex({ role: 1, createdAt: -1 }),
        reviews.createIndex({ productId: 1, createdAt: -1 }),
        reviews.createIndex({ buyerEmail: 1, productId: 1 }, { unique: true }),
        reviews.createIndex({ createdAt: -1 }),
        reviews.createIndex({ rating: 1, createdAt: -1 }),
        sellerApplications.createIndex({ applicantEmail: 1, status: 1 }),
        sellerApplications.createIndex({ status: 1, createdAt: -1 }),
      ]);
    })();
    mongoGlobal.__pixelmartDatabaseReadyPromise = databaseReadyPromise;
    databaseReadyPromise.catch(() => {
      if (mongoGlobal.__pixelmartDatabaseReadyPromise === databaseReadyPromise) {
        mongoGlobal.__pixelmartDatabaseReadyPromise = null;
      }
      databaseReadyPromise = null;
    });
  }

  return databaseReadyPromise;
}

app.use(async (req, res, next) => {
  try {
    await ensureDatabaseReady();
    return next();
  } catch (error) {
    console.error("Database initialization failed:", error?.message || error);
    return res.status(503).json({ message: "Database unavailable." });
  }
});

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseNonNegativeNumberQuery(value) {
  if (typeof value !== "string") return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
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

app.post("/api/ai/chat", async (req, res) => {
  try {
    if (!ai) {
      return res.status(500).json({ message: "Gemini API key is missing." });
    }

    const message =
      typeof req.body?.message === "string" ? req.body.message.trim() : "";

    if (!message) {
      return res.status(400).json({ message: "Message is required." });
    }

    const approvedProducts = await products
      .find(
        { status: "approved" },
        { projection: { downloadFileUrl: 0, downloadUrl: 0 } },
      )
      .sort({ totalSales: -1, createdAt: -1 })
      .limit(30)
      .toArray();

    const safeProducts = approvedProducts.map((product) => ({
      id: String(product._id),
      title: product.title,
      description: product.description,
      category: product.category,
      price: product.price,
      rating: product.rating ?? 0,
      totalSales: product.totalSales ?? 0,
      sellerName: product.sellerName,
      image: product.image,
      tags: product.tags ?? [],
    }));

    const prompt = `
You are PixelMart's AI product finder.
Recommend products only from the provided list.
Never invent a product, price, rating, or link.
Prices are in USD.
Recommend maximum 4 products.
If nothing matches, return an empty recommendedIds array.

Return only valid JSON in this format:
{"reply":"your short answer","recommendedIds":["product-id"]}

User message: ${message}

Products:
${JSON.stringify(safeProducts)}
`;

    const response = await ai.models.generateContent({
      model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
      },
    });

    const aiResult = JSON.parse(response.text);
    const recommendedIds = Array.isArray(aiResult.recommendedIds)
      ? aiResult.recommendedIds.slice(0, 4)
      : [];

    const recommendedProducts = recommendedIds
      .map((id) => safeProducts.find((product) => product.id === id))
      .filter(Boolean);

    return res.status(200).json({
      reply:
        typeof aiResult.reply === "string"
          ? aiResult.reply
          : "Here are some products you may like.",
      recommendedProducts,
    });
  } catch (error) {
    console.error("Gemini chat failed:", error);
    return res.status(500).json({ message: "AI chat failed. Please try again." });
  }
});

app.get("/api/home", async (req, res) => {
  try {
    const approvedMatch = { status: "approved" };
    const publicProductProjection = { downloadFileUrl: 0, downloadUrl: 0 };

    const [
      categories,
      featuredApproved,
      newestApproved,
      trending,
      topSellers,
      statsAgg,
      homeReviews,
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
        .find(
          { ...approvedMatch, featured: true },
          { projection: publicProductProjection },
        )
        .sort({ createdAt: -1, _id: -1 })
        .limit(6)
        .toArray(),
      products
        .find(approvedMatch, { projection: publicProductProjection })
        .sort({ createdAt: -1, _id: -1 })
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
      reviews
        .aggregate([
          {
            $lookup: {
              from: "products",
              let: { reviewProductId: "$productId" },
              pipeline: [
                {
                  $match: {
                    status: "approved",
                    $expr: {
                      $eq: [
                        "$_id",
                        {
                          $convert: {
                            input: "$$reviewProductId",
                            to: "objectId",
                            onError: null,
                            onNull: null,
                          },
                        },
                      ],
                    },
                  },
                },
                { $project: { _id: 1 } },
              ],
              as: "reviewedProduct",
            },
          },
          { $match: { "reviewedProduct.0": { $exists: true } } },
          { $sort: { createdAt: -1, _id: -1 } },
          { $project: { buyerEmail: 0, reviewedProduct: 0 } },
          { $limit: 6 },
        ])
        .toArray(),
    ]);

    const featured = [];
    const featuredProductIds = new Set();

    for (const product of [...featuredApproved, ...newestApproved]) {
      if (featured.length >= 6) break;
      const productId = String(product._id);
      if (featuredProductIds.has(productId)) continue;
      featuredProductIds.add(productId);
      featured.push(product);
    }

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
      reviews: homeReviews,
    });
  } catch (error) {
    console.error("Failed to load homepage data:", error);
    return res.status(500).json({ message: "Failed to load homepage data." });
  }
});

app.get("/users", verifyJWT, requireRole("admin"), async (req, res) => {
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
    const minPrice = parseNonNegativeNumberQuery(req.query.minPrice);
    const maxPrice = parseNonNegativeNumberQuery(req.query.maxPrice);
    const parsedMinRating = parseNonNegativeNumberQuery(req.query.minRating);
    const minRating =
      parsedMinRating !== null && parsedMinRating <= 5 ? parsedMinRating : null;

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

    if (minPrice !== null || maxPrice !== null) {
      filter.price = {};
      if (minPrice !== null) filter.price.$gte = minPrice;
      if (maxPrice !== null) filter.price.$lte = maxPrice;
    }

    if (minRating !== null && minRating > 0) {
      filter.rating = { $gte: minRating };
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

app.get("/api/products/mine", verifyJWT, requireRole("seller"), async (req, res) => {
  try {
    const sellerAccount = await requireSellerByEmail(req.user.email);
    if (!sellerAccount) {
      return res.status(403).json({ message: "Seller access required." });
    }

    const sellerEmail = String(sellerAccount.email || "").trim().toLowerCase();

    const sellerProducts = await products
      .find({ sellerEmail, status: { $ne: "deleted" } })
      .sort({ createdAt: -1 })
      .toArray();

    return res.status(200).json(sellerProducts);
  } catch (error) {
    console.error("Failed to load seller products:", error);
    return res.status(500).json({ message: "Failed to load seller products." });
  }
});

app.get("/api/products/mine/:id", verifyJWT, requireRole("seller"), async (req, res) => {
  try {
    const sellerAccount = await requireSellerByEmail(req.user.email);
    if (!sellerAccount) {
      return res.status(403).json({ message: "Seller access required." });
    }

    const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!ObjectId.isValid(id)) {
      return res.status(404).json({ message: "Product not found." });
    }

    const product = await products.findOne({
      _id: new ObjectId(id),
      status: { $ne: "deleted" },
    });

    if (!product) {
      return res.status(404).json({ message: "Product not found." });
    }

    const sellerEmail = String(sellerAccount.email || "").trim().toLowerCase();
    const ownerEmail = String(product.sellerEmail || "").trim().toLowerCase();

    if (ownerEmail !== sellerEmail) {
      return res
        .status(403)
        .json({ message: "You can only access your own products." });
    }

    return res.status(200).json({
      ...product,
      downloadFileUrl: product.downloadFileUrl ?? product.downloadUrl ?? "",
    });
  } catch (error) {
    console.error("Failed to load seller product:", error);
    return res.status(500).json({ message: "Failed to load product." });
  }
});

app.patch("/api/products/:id", verifyJWT, requireRole("seller"), async (req, res) => {
  try {
    const {
      title,
      description,
      category,
      price,
      thumbnail,
      image,
      downloadFileUrl,
      downloadUrl,
      tags,
    } = req.body ?? {};

    const sellerAccount = await requireSellerByEmail(req.user.email);
    if (!sellerAccount) {
      return res.status(403).json({ message: "Seller access required." });
    }

    const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!ObjectId.isValid(id)) {
      return res.status(404).json({ message: "Product not found." });
    }

    const existingProduct = await products.findOne({
      _id: new ObjectId(id),
      status: { $ne: "deleted" },
    });

    if (!existingProduct) {
      return res.status(404).json({ message: "Product not found." });
    }

    const sellerEmail = String(sellerAccount.email || "").trim().toLowerCase();
    const ownerEmail = String(existingProduct.sellerEmail || "")
      .trim()
      .toLowerCase();

    if (ownerEmail !== sellerEmail) {
      return res
        .status(403)
        .json({ message: "You can only edit your own products." });
    }

    const normalizedTitle = typeof title === "string" ? title.trim() : "";
    const normalizedDescription =
      typeof description === "string" ? description.trim() : "";
    const normalizedCategory =
      typeof category === "string" ? category.trim() : "";
    const rawImage = typeof image === "string" ? image : thumbnail;
    const normalizedImage = typeof rawImage === "string" ? rawImage.trim() : "";
    const rawDownloadUrl =
      typeof downloadFileUrl === "string" ? downloadFileUrl : downloadUrl;
    const normalizedDownloadUrl =
      typeof rawDownloadUrl === "string" ? rawDownloadUrl.trim() : "";
    const normalizedPrice =
      typeof price === "number" || typeof price === "string"
        ? Number(price)
        : Number.NaN;

    if (
      !normalizedTitle ||
      !normalizedDescription ||
      !normalizedCategory ||
      !normalizedImage ||
      !normalizedDownloadUrl
    ) {
      return res
        .status(400)
        .json({ message: "All required fields must be filled." });
    }

    if (!PRODUCT_CATEGORIES.includes(normalizedCategory)) {
      return res.status(400).json({ message: "Invalid product category." });
    }

    if (!Number.isFinite(normalizedPrice) || normalizedPrice <= 0) {
      return res
        .status(400)
        .json({ message: "Price must be greater than 0." });
    }

    if (!isValidHttpUrl(normalizedImage)) {
      return res
        .status(400)
        .json({ message: "Thumbnail image must be a valid URL." });
    }

    if (!isValidHttpUrl(normalizedDownloadUrl)) {
      return res
        .status(400)
        .json({ message: "Download URL must be a valid URL." });
    }

    const wasApproved = existingProduct.status === "approved";
    const nextStatus = wasApproved ? "pending" : existingProduct.status;

    const updatedProduct = await products.findOneAndUpdate(
      { _id: existingProduct._id },
      {
        $set: {
          title: normalizedTitle,
          description: normalizedDescription,
          category: normalizedCategory,
          price: normalizedPrice,
          image: normalizedImage,
          downloadUrl: normalizedDownloadUrl,
          downloadFileUrl: normalizedDownloadUrl,
          tags: normalizeTags(tags),
          status: nextStatus,
          featured: false,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" },
    );

    return res.status(200).json({
      ...updatedProduct,
      downloadFileUrl:
        updatedProduct?.downloadFileUrl ?? updatedProduct?.downloadUrl ?? "",
      sentBackToPending: wasApproved,
    });
  } catch (error) {
    console.error("Failed to update product:", error);
    return res.status(500).json({ message: "Failed to update product." });
  }
});

app.delete("/api/products/:id", verifyJWT, requireRole("seller"), async (req, res) => {
  try {
    const sellerAccount = await requireSellerByEmail(req.user.email);
    if (!sellerAccount) {
      return res.status(403).json({ message: "Seller access required." });
    }

    const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!ObjectId.isValid(id)) {
      return res.status(404).json({ message: "Product not found." });
    }

    const existingProduct = await products.findOne({
      _id: new ObjectId(id),
      status: { $ne: "deleted" },
    });

    if (!existingProduct) {
      return res.status(404).json({ message: "Product not found." });
    }

    const sellerEmail = String(sellerAccount.email || "").trim().toLowerCase();
    const ownerEmail = String(existingProduct.sellerEmail || "")
      .trim()
      .toLowerCase();

    if (ownerEmail !== sellerEmail) {
      return res
        .status(403)
        .json({ message: "You can only delete your own products." });
    }

    const paidOrdersCount = await orders.countDocuments({
      productId: String(existingProduct._id),
      status: "paid",
    });

    if (paidOrdersCount > 0) {
      await products.updateOne(
        { _id: existingProduct._id },
        {
          $set: {
            status: "deleted",
            featured: false,
            deletedAt: new Date(),
            updatedAt: new Date(),
          },
        },
      );

      return res.status(200).json({
        deleted: true,
        mode: "soft",
        id: String(existingProduct._id),
        message:
          "Product has paid orders, so it was archived to preserve buyer order history and downloads.",
      });
    }

    await products.deleteOne({ _id: existingProduct._id });

    return res.status(200).json({
      deleted: true,
      mode: "hard",
      id: String(existingProduct._id),
      message: "Product deleted permanently.",
    });
  } catch (error) {
    console.error("Failed to delete product:", error);
    return res.status(500).json({ message: "Failed to delete product." });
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

app.post("/api/products", verifyJWT, requireRole("seller"), async (req, res) => {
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
    const normalizedPrice =
      typeof price === "number" || typeof price === "string"
        ? Number(price)
        : Number.NaN;

    if (
      !normalizedTitle ||
      !normalizedDescription ||
      !normalizedCategory ||
      !normalizedImage ||
      !normalizedDownloadUrl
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

    const sellerEmail = req.user.email;
    const seller = await users.findOne({ email: sellerEmail });

    if (!seller) {
      return res.status(403).json({ message: "Seller account not found." });
    }

    if (String(seller.role || "").trim().toLowerCase() !== "seller") {
      return res.status(403).json({ message: "Only seller accounts can add products." });
    }

    if (normalizedSellerId && String(seller._id) !== normalizedSellerId) {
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
      sellerEmail,
      status: "pending",
      featured: false,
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

app.get("/api/admin/products", verifyJWT, requireRole("admin"), async (req, res) => {
  try {
    const adminAccount = await requireAdminByEmail(req.user.email);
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

    const filter = status === "all" ? { status: { $ne: "deleted" } } : { status };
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

app.patch("/api/admin/products/:id/status", verifyJWT, requireRole("admin"), async (req, res) => {
  try {
    const { status } = req.body ?? {};
    const adminAccount = await requireAdminByEmail(req.user.email);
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

    const statusUpdate = {
      status: normalizedStatus,
      updatedAt: new Date(),
    };

    if (normalizedStatus !== "approved") {
      statusUpdate.featured = false;
    }

    const updatedProduct = await products.findOneAndUpdate(
      { _id: new ObjectId(id), status: { $ne: "deleted" } },
      { $set: statusUpdate },
      {
        returnDocument: "after",
        projection: { downloadFileUrl: 0, downloadUrl: 0 },
      },
    );

    if (!updatedProduct) {
      return res.status(404).json({ message: "Product not found." });
    }

    return res.status(200).json({
      ...updatedProduct,
      message: `Product "${updatedProduct.title?.trim() || "Untitled product"}" was ${normalizedStatus}.`,
    });
  } catch (error) {
    console.error("Failed to update product status:", error);
    return res.status(500).json({ message: "Failed to update product status." });
  }
});

app.patch("/api/admin/products/:id/featured", verifyJWT, requireRole("admin"), async (req, res) => {
  try {
    const { featured } = req.body ?? {};
    const adminAccount = await requireAdminByEmail(req.user.email);
    if (!adminAccount) {
      return res.status(403).json({ message: "Admin access required." });
    }

    if (typeof featured !== "boolean") {
      return res.status(400).json({
        message: "Featured must be true or false.",
      });
    }

    const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!ObjectId.isValid(id)) {
      return res.status(404).json({ message: "Product not found." });
    }

    const existingProduct = await products.findOne(
      { _id: new ObjectId(id) },
      { projection: { downloadFileUrl: 0, downloadUrl: 0 } },
    );

    if (!existingProduct) {
      return res.status(404).json({ message: "Product not found." });
    }

    const currentStatus = String(existingProduct.status || "")
      .trim()
      .toLowerCase();

    if (currentStatus !== "approved") {
      if (existingProduct.featured !== false) {
        await products.updateOne(
          { _id: existingProduct._id },
          { $set: { featured: false, updatedAt: new Date() } },
        );
      }

      if (featured) {
        return res
          .status(400)
          .json({ message: "Only approved products can be featured." });
      }

      const clearedProduct = await products.findOne(
        { _id: existingProduct._id },
        { projection: { downloadFileUrl: 0, downloadUrl: 0 } },
      );

      return res.status(200).json({
        ...(clearedProduct ?? existingProduct),
        featured: false,
        message:
          "Only approved products can be featured. Featured status remains off.",
      });
    }

    const updatedProduct = await products.findOneAndUpdate(
      { _id: existingProduct._id, status: "approved" },
      { $set: { featured, updatedAt: new Date() } },
      {
        returnDocument: "after",
        projection: { downloadFileUrl: 0, downloadUrl: 0 },
      },
    );

    if (!updatedProduct) {
      await products.updateOne(
        { _id: existingProduct._id },
        { $set: { featured: false, updatedAt: new Date() } },
      );
      return res
        .status(409)
        .json({ message: "Only approved products can be featured." });
    }

    return res.status(200).json({
      ...updatedProduct,
      message: featured
        ? "Product is now featured on the homepage."
        : "Product was removed from featured.",
    });
  } catch (error) {
    console.error("Failed to update product featured status:", error);
    return res
      .status(500)
      .json({ message: "Failed to update product featured status." });
  }
});

app.delete("/api/admin/products/:id", verifyJWT, requireRole("admin"), async (req, res) => {
  try {
    const adminAccount = await requireAdminByEmail(req.user.email);
    if (!adminAccount) {
      return res.status(403).json({ message: "Admin access required." });
    }

    const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!ObjectId.isValid(id)) {
      return res.status(404).json({ message: "Product not found." });
    }

    const existingProduct = await products.findOne({
      _id: new ObjectId(id),
      status: { $ne: "deleted" },
    });

    if (!existingProduct) {
      return res.status(404).json({ message: "Product not found." });
    }

    const paidOrdersCount = await orders.countDocuments({
      productId: { $in: [String(existingProduct._id), existingProduct._id] },
      status: "paid",
    });

    if (paidOrdersCount > 0) {
      await products.updateOne(
        { _id: existingProduct._id },
        {
          $set: {
            status: "deleted",
            featured: false,
            deletedAt: new Date(),
            updatedAt: new Date(),
          },
        },
      );

      return res.status(200).json({
        deleted: true,
        mode: "soft",
        id: String(existingProduct._id),
        message:
          "Product has paid orders, so it was archived and unfeatured to preserve buyer order history and downloads.",
      });
    }

    await products.deleteOne({ _id: existingProduct._id });

    return res.status(200).json({
      deleted: true,
      mode: "hard",
      id: String(existingProduct._id),
      message: "Product deleted permanently.",
    });
  } catch (error) {
    console.error("Failed to delete product as admin:", error);
    return res.status(500).json({ message: "Failed to delete product." });
  }
});

app.get("/api/admin/stats", verifyJWT, requireRole("admin"), async (req, res) => {
  try {
    const adminAccount = await requireAdminByEmail(req.user.email);
    if (!adminAccount) {
      return res.status(403).json({ message: "Admin access required." });
    }

    const [
      userStatsAgg,
      productStatsAgg,
      orderSummaryAgg,
      totalReviews,
      pendingSellerApplications,
      recentOrders,
      topProducts,
      topSellers,
    ] = await Promise.all([
      users
        .aggregate([
          {
            $facet: {
              total: [{ $count: "count" }],
              buyers: [{ $match: { role: "buyer" } }, { $count: "count" }],
              sellers: [{ $match: { role: "seller" } }, { $count: "count" }],
            },
          },
        ])
        .toArray(),
      products
        .aggregate([
          { $match: { status: { $ne: "deleted" } } },
          {
            $facet: {
              total: [{ $count: "count" }],
              pending: [
                { $match: { status: "pending" } },
                { $count: "count" },
              ],
            },
          },
        ])
        .toArray(),
      orders
        .aggregate([
          { $match: { status: "paid" } },
          {
            $group: {
              _id: null,
              paidOrders: { $sum: 1 },
              grossRevenue: { $sum: { $ifNull: ["$amount", 0] } },
              platformCommission: {
                $sum: { $ifNull: ["$commission", 0] },
              },
              sellerPayouts: {
                $sum: { $ifNull: ["$sellerEarning", 0] },
              },
            },
          },
          {
            $project: {
              _id: 0,
              paidOrders: 1,
              grossRevenue: { $round: ["$grossRevenue", 2] },
              platformCommission: { $round: ["$platformCommission", 2] },
              sellerPayouts: { $round: ["$sellerPayouts", 2] },
            },
          },
        ])
        .toArray(),
      reviews.countDocuments({}),
      sellerApplications.countDocuments({ status: "pending" }),
      orders
        .find(
          {},
          {
            projection: {
              _id: 1,
              productId: 1,
              productTitle: 1,
              productImage: 1,
              buyerEmail: 1,
              sellerEmail: 1,
              amount: 1,
              commission: 1,
              sellerEarning: 1,
              status: 1,
              createdAt: 1,
            },
          },
        )
        .sort({ createdAt: -1, _id: -1 })
        .limit(5)
        .toArray(),
      products
        .aggregate([
          { $match: { status: { $ne: "deleted" } } },
          { $sort: { totalSales: -1, createdAt: -1, _id: -1 } },
          { $limit: 5 },
          {
            $project: {
              _id: 1,
              title: 1,
              image: 1,
              category: 1,
              price: 1,
              totalSales: 1,
              sellerName: 1,
              status: 1,
            },
          },
        ])
        .toArray(),
      orders
        .aggregate([
          { $match: { status: "paid" } },
          { $sort: { createdAt: -1, _id: -1 } },
          {
            $group: {
              _id: { $toLower: { $ifNull: ["$sellerEmail", ""] } },
              sellerName: { $first: "$sellerName" },
              paidOrders: { $sum: 1 },
              grossSales: { $sum: { $ifNull: ["$amount", 0] } },
              commission: { $sum: { $ifNull: ["$commission", 0] } },
              sellerEarning: {
                $sum: { $ifNull: ["$sellerEarning", 0] },
              },
            },
          },
          { $sort: { grossSales: -1, paidOrders: -1, _id: 1 } },
          { $limit: 5 },
          {
            $project: {
              _id: 0,
              sellerEmail: "$_id",
              sellerName: 1,
              paidOrders: 1,
              grossSales: { $round: ["$grossSales", 2] },
              commission: { $round: ["$commission", 2] },
              sellerEarning: { $round: ["$sellerEarning", 2] },
            },
          },
        ])
        .toArray(),
    ]);

    const userStats = userStatsAgg[0] ?? {};
    const productStats = productStatsAgg[0] ?? {};
    const orderSummary = orderSummaryAgg[0] ?? {};

    return res.status(200).json({
      totalUsers: userStats.total?.[0]?.count ?? 0,
      buyers: userStats.buyers?.[0]?.count ?? 0,
      sellers: userStats.sellers?.[0]?.count ?? 0,
      products: productStats.total?.[0]?.count ?? 0,
      pendingProducts: productStats.pending?.[0]?.count ?? 0,
      paidOrders: orderSummary.paidOrders ?? 0,
      grossRevenue: orderSummary.grossRevenue ?? 0,
      platformCommission: orderSummary.platformCommission ?? 0,
      sellerPayouts: orderSummary.sellerPayouts ?? 0,
      totalReviews,
      pendingSellerApplications,
      recentOrders,
      topProducts,
      topSellers,
    });
  } catch (error) {
    console.error("Failed to load admin stats:", error);
    return res.status(500).json({ message: "Failed to load admin stats." });
  }
});

app.get("/api/admin/revenue-chart", verifyJWT, requireRole("admin"), async (req, res) => {
  try {
    const adminAccount = await requireAdminByEmail(req.user.email);
    if (!adminAccount) {
      return res.status(403).json({ message: "Admin access required." });
    }

    const rawDays =
      typeof req.query.days === "string" ? req.query.days.trim() : "";
    const parsedDays = rawDays ? Number.parseInt(rawDays, 10) : Number.NaN;
    const days =
      Number.isInteger(parsedDays) && parsedDays > 0
        ? Math.min(parsedDays, MAX_ADMIN_REVENUE_CHART_DAYS)
        : DEFAULT_ADMIN_REVENUE_CHART_DAYS;

    const now = new Date();
    const todayUtc = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const startDate = new Date(
      todayUtc.getTime() - (days - 1) * MS_PER_DAY,
    );
    const endDate = new Date(todayUtc.getTime() + MS_PER_DAY);

    const dailyStats = await orders
      .aggregate([
        {
          $match: {
            status: "paid",
            createdAt: { $gte: startDate, $lt: endDate },
          },
        },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m-%d",
                date: "$createdAt",
                timezone: "UTC",
              },
            },
            orders: { $sum: 1 },
            revenue: { $sum: { $ifNull: ["$amount", 0] } },
            commission: { $sum: { $ifNull: ["$commission", 0] } },
          },
        },
        {
          $project: {
            _id: 0,
            date: "$_id",
            orders: 1,
            revenue: { $round: ["$revenue", 2] },
            commission: { $round: ["$commission", 2] },
          },
        },
        { $sort: { date: 1 } },
      ])
      .toArray();

    const statsByDate = new Map(
      dailyStats.map((day) => [day.date, day]),
    );

    const rows = Array.from({ length: days }, (_, index) => {
      const date = new Date(
        startDate.getTime() + index * MS_PER_DAY,
      )
        .toISOString()
        .slice(0, 10);
      const day = statsByDate.get(date);

      return {
        date,
        orders: Number(day?.orders ?? 0),
        revenue: Number(day?.revenue ?? 0),
        commission: Number(day?.commission ?? 0),
      };
    });

    const totals = rows.reduce(
      (accumulator, row) => ({
        orders: accumulator.orders + row.orders,
        revenue: Number((accumulator.revenue + row.revenue).toFixed(2)),
        commission: Number(
          (accumulator.commission + row.commission).toFixed(2),
        ),
      }),
      { orders: 0, revenue: 0, commission: 0 },
    );

    return res.status(200).json({
      days,
      currency: "USD",
      rows,
      totals,
    });
  } catch (error) {
    console.error("Failed to load admin revenue chart:", error);
    return res.status(500).json({ message: "Failed to load revenue chart." });
  }
});

app.get("/api/admin/orders", verifyJWT, requireRole("admin"), async (req, res) => {
  try {
    const adminAccount = await requireAdminByEmail(req.user.email);
    if (!adminAccount) {
      return res.status(403).json({ message: "Admin access required." });
    }

    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";
    const rawStatus =
      typeof req.query.status === "string"
        ? req.query.status.trim().toLowerCase()
        : "all";
    const status = rawStatus || "all";
    const rawPage =
      typeof req.query.page === "string"
        ? Number.parseInt(req.query.page, 10)
        : Number.NaN;
    const rawLimit =
      typeof req.query.limit === "string"
        ? Number.parseInt(req.query.limit, 10)
        : Number.NaN;
    const page =
      Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
    const limit =
      Number.isInteger(rawLimit) && rawLimit > 0
        ? Math.min(rawLimit, MAX_ADMIN_RECORDS_LIMIT)
        : DEFAULT_ADMIN_RECORDS_LIMIT;

    const filter = {};
    if (status !== "all") {
      filter.status = status;
    }
    if (search) {
      const searchPattern = new RegExp(escapeRegex(search), "i");
      filter.$or = [
        { productTitle: searchPattern },
        { buyerEmail: searchPattern },
        { sellerEmail: searchPattern },
      ];
    }

    const [total, orderList] = await Promise.all([
      orders.countDocuments(filter),
      orders
        .find(filter, {
          projection: {
            _id: 1,
            productId: 1,
            productTitle: 1,
            productImage: 1,
            buyerEmail: 1,
            sellerEmail: 1,
            amount: 1,
            commission: 1,
            sellerEarning: 1,
            status: 1,
            createdAt: 1,
          },
        })
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
    ]);

    return res.status(200).json({
      orders: orderList,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    console.error("Failed to load admin orders:", error);
    return res.status(500).json({ message: "Failed to load admin orders." });
  }
});

app.get("/api/admin/payments", verifyJWT, requireRole("admin"), async (req, res) => {
  try {
    const adminAccount = await requireAdminByEmail(req.user.email);
    if (!adminAccount) {
      return res.status(403).json({ message: "Admin access required." });
    }

    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";
    const rawStatus =
      typeof req.query.status === "string"
        ? req.query.status.trim().toLowerCase()
        : "all";
    const status = rawStatus || "all";
    const rawPage =
      typeof req.query.page === "string"
        ? Number.parseInt(req.query.page, 10)
        : Number.NaN;
    const rawLimit =
      typeof req.query.limit === "string"
        ? Number.parseInt(req.query.limit, 10)
        : Number.NaN;
    const page =
      Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
    const limit =
      Number.isInteger(rawLimit) && rawLimit > 0
        ? Math.min(rawLimit, MAX_ADMIN_RECORDS_LIMIT)
        : DEFAULT_ADMIN_RECORDS_LIMIT;

    const filter = {};
    if (status !== "all") {
      filter.status = status;
    }
    if (search) {
      const searchPattern = new RegExp(escapeRegex(search), "i");
      filter.$or = [
        { buyerEmail: searchPattern },
        { sellerEmail: searchPattern },
        { stripeSessionId: searchPattern },
      ];
    }

    const [total, paymentList] = await Promise.all([
      payments.countDocuments(filter),
      payments
        .find(filter, {
          projection: {
            _id: 1,
            orderId: 1,
            productId: 1,
            buyerEmail: 1,
            sellerEmail: 1,
            amount: 1,
            commission: 1,
            sellerEarning: 1,
            status: 1,
            stripeSessionId: 1,
            createdAt: 1,
          },
        })
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
    ]);

    const productIds = [
      ...new Set(
        paymentList
          .map((payment) => payment.productId)
          .filter((value) => value && ObjectId.isValid(value))
          .map((value) => String(value)),
      ),
    ];
    const orderIds = [
      ...new Set(
        paymentList
          .map((payment) => payment.orderId)
          .filter((value) => value && ObjectId.isValid(value))
          .map((value) => String(value)),
      ),
    ];

    const [productDocs, orderDocs] = await Promise.all([
      productIds.length
        ? products
            .find(
              { _id: { $in: productIds.map((id) => new ObjectId(id)) } },
              { projection: { title: 1 } },
            )
            .toArray()
        : [],
      orderIds.length
        ? orders
            .find(
              { _id: { $in: orderIds.map((id) => new ObjectId(id)) } },
              { projection: { productTitle: 1 } },
            )
            .toArray()
        : [],
    ]);

    const productTitles = new Map(
      productDocs.map((product) => [String(product._id), product.title]),
    );
    const orderTitles = new Map(
      orderDocs.map((order) => [String(order._id), order.productTitle]),
    );
    const enrichedPayments = paymentList.map((payment) => ({
      ...payment,
      productTitle:
        productTitles.get(String(payment.productId || "")) ||
        orderTitles.get(String(payment.orderId || "")) ||
        "",
    }));

    return res.status(200).json({
      payments: enrichedPayments,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    console.error("Failed to load admin payments:", error);
    return res.status(500).json({ message: "Failed to load admin payments." });
  }
});

function normalizeAdminUserRole(rawRole) {
  const normalizedRole =
    typeof rawRole === "string" ? rawRole.trim().toLowerCase() : "";
  return normalizedRole || "buyer";
}

function serializeAdminUser(user) {
  return {
    id: String(user._id),
    name: typeof user.name === "string" ? user.name : "",
    email: typeof user.email === "string" ? user.email : "",
    image: typeof user.image === "string" ? user.image : "",
    role: normalizeAdminUserRole(user.role),
    createdAt: user.createdAt ?? null,
  };
}

function serializeAdminReview(review) {
  const numericRating = Number(review.rating);
  return {
    _id: String(review._id),
    productId:
      review.productId !== null && review.productId !== undefined
        ? String(review.productId)
        : "",
    productTitle:
      typeof review.productTitle === "string" ? review.productTitle : "",
    buyerName: typeof review.buyerName === "string" ? review.buyerName : "",
    buyerEmail: typeof review.buyerEmail === "string" ? review.buyerEmail : "",
    rating: Number.isFinite(numericRating) ? numericRating : 0,
    comment: typeof review.comment === "string" ? review.comment : "",
    createdAt: review.createdAt ?? null,
  };
}

function parseAdminPagination(query) {
  const rawPage =
    typeof query.page === "string"
      ? Number.parseInt(query.page, 10)
      : Number.NaN;
  const rawLimit =
    typeof query.limit === "string"
      ? Number.parseInt(query.limit, 10)
      : Number.NaN;
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const limit =
    Number.isInteger(rawLimit) && rawLimit > 0
      ? Math.min(rawLimit, MAX_ADMIN_RECORDS_LIMIT)
      : DEFAULT_ADMIN_RECORDS_LIMIT;

  return { page, limit };
}

async function recalculateProductRatingSummary(rawProductId) {
  const productId =
    rawProductId !== null && rawProductId !== undefined
      ? String(rawProductId).trim()
      : "";

  if (!productId || !ObjectId.isValid(productId)) {
    return { productId, productRating: 0, productReviewCount: 0 };
  }

  const productObjectId = new ObjectId(productId);
  const [ratingAgg] = await reviews
    .aggregate([
      {
        $match: {
          productId: { $in: [productId, productObjectId] },
        },
      },
      {
        $group: {
          _id: null,
          averageRating: { $avg: "$rating" },
          reviewCount: { $sum: 1 },
        },
      },
    ])
    .toArray();

  const productRating = Number((ratingAgg?.averageRating ?? 0).toFixed(2));
  const productReviewCount = ratingAgg?.reviewCount ?? 0;

  await products.updateOne(
    { _id: productObjectId },
    {
      $set: {
        rating: productRating,
        reviewCount: productReviewCount,
        updatedAt: new Date(),
      },
    },
  );

  return { productId, productRating, productReviewCount };
}

function buildAdminUserRoleCondition(role) {
  if (role === "buyer") {
    return {
      $or: [
        { role: { $exists: false } },
        { role: null },
        { role: "" },
        { role: /^\s*$/ },
        { role: /^\s*buyer\s*$/i },
      ],
    };
  }

  return { role: new RegExp(`^\\s*${escapeRegex(role)}\\s*$`, "i") };
}

async function deleteUserAuthRecords(userId) {
  const existingCollections = await database
    .listCollections({}, { nameOnly: true })
    .toArray();
  const existingNames = new Set(
    existingCollections.map((collection) => collection.name),
  );
  const collectionNames = ["session", "account"].filter((name) =>
    existingNames.has(name),
  );

  if (collectionNames.length === 0) return;

  const userIdVariants = [userId, String(userId)];
  if (typeof userId === "string" && ObjectId.isValid(userId)) {
    userIdVariants.push(new ObjectId(userId));
  }

  await Promise.all(
    collectionNames.map((name) =>
      database.collection(name).deleteMany({
        userId: { $in: userIdVariants },
      }),
    ),
  );
}

app.get("/api/admin/users", verifyJWT, requireRole("admin"), async (req, res) => {
  try {
    const adminAccount = await requireAdminByEmail(req.user.email);
    if (!adminAccount) {
      return res.status(403).json({ message: "Admin access required." });
    }

    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";
    const rawRole =
      typeof req.query.role === "string"
        ? req.query.role.trim().toLowerCase()
        : "all";
    const role = rawRole || "all";

    if (!ADMIN_USER_ROLE_FILTERS.includes(role)) {
      return res.status(400).json({
        message: "Role must be one of: buyer, seller, admin, all.",
      });
    }

    const { page, limit } = parseAdminPagination(req.query);
    const conditions = [];

    if (role !== "all") {
      conditions.push(buildAdminUserRoleCondition(role));
    }

    if (search) {
      const searchPattern = new RegExp(escapeRegex(search), "i");
      conditions.push({
        $or: [{ name: searchPattern }, { email: searchPattern }],
      });
    }

    const filter =
      conditions.length === 0
        ? {}
        : conditions.length === 1
          ? conditions[0]
          : { $and: conditions };

    const [total, userList] = await Promise.all([
      users.countDocuments(filter),
      users
        .find(filter, {
          projection: {
            _id: 1,
            name: 1,
            email: 1,
            image: 1,
            role: 1,
            createdAt: 1,
          },
        })
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
    ]);

    return res.status(200).json({
      users: userList.map(serializeAdminUser),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    console.error("Failed to load admin users:", error);
    return res.status(500).json({ message: "Failed to load admin users." });
  }
});

app.patch("/api/admin/users/:id/role", verifyJWT, requireRole("admin"), async (req, res) => {
  try {
    const adminAccount = await requireAdminByEmail(req.user.email);
    if (!adminAccount) {
      return res.status(403).json({ message: "Admin access required." });
    }

    const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
    const nextRole =
      typeof req.body?.role === "string"
        ? req.body.role.trim().toLowerCase()
        : "";

    if (!ADMIN_USER_MUTATION_ROLES.includes(nextRole)) {
      return res
        .status(400)
        .json({ message: "Role must be either buyer or seller." });
    }

    if (!ObjectId.isValid(id)) {
      return res.status(404).json({ message: "User not found." });
    }

    const targetUser = await users.findOne({ _id: new ObjectId(id) });
    if (!targetUser) {
      return res.status(404).json({ message: "User not found." });
    }

    const adminEmail = String(adminAccount.email || "").trim().toLowerCase();
    const targetEmail = String(targetUser.email || "").trim().toLowerCase();
    const isSelf =
      String(targetUser._id) === String(adminAccount._id) ||
      (adminEmail && targetEmail === adminEmail);

    if (isSelf) {
      return res
        .status(403)
        .json({ message: "You cannot change your own role." });
    }

    if (normalizeAdminUserRole(targetUser.role) === "admin") {
      return res
        .status(403)
        .json({ message: "Admin roles cannot be changed." });
    }

    const updatedUser = await users.findOneAndUpdate(
      { _id: targetUser._id },
      { $set: { role: nextRole, updatedAt: new Date() } },
      {
        returnDocument: "after",
        projection: {
          _id: 1,
          name: 1,
          email: 1,
          image: 1,
          role: 1,
          createdAt: 1,
        },
      },
    );

    return res
      .status(200)
      .json(serializeAdminUser(updatedUser ?? { ...targetUser, role: nextRole }));
  } catch (error) {
    console.error("Failed to update admin user role:", error);
    return res.status(500).json({ message: "Failed to update user role." });
  }
});

app.delete("/api/admin/users/:id", verifyJWT, requireRole("admin"), async (req, res) => {
  try {
    const adminAccount = await requireAdminByEmail(req.user.email);
    if (!adminAccount) {
      return res.status(403).json({ message: "Admin access required." });
    }

    const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!ObjectId.isValid(id)) {
      return res.status(404).json({ message: "User not found." });
    }

    const targetUser = await users.findOne(
      { _id: new ObjectId(id) },
      { projection: { _id: 1, name: 1, email: 1, role: 1 } },
    );
    if (!targetUser) {
      return res.status(404).json({ message: "User not found." });
    }

    const adminEmail = String(adminAccount.email || "").trim().toLowerCase();
    const targetEmail = String(targetUser.email || "").trim().toLowerCase();
    const isSelf =
      String(targetUser._id) === String(adminAccount._id) ||
      (adminEmail && targetEmail === adminEmail);

    if (isSelf) {
      return res
        .status(403)
        .json({ message: "You cannot delete your own account." });
    }

    const targetRole = normalizeAdminUserRole(targetUser.role);
    if (targetRole === "admin") {
      return res
        .status(403)
        .json({ message: "Admin accounts cannot be deleted." });
    }

    if (targetRole !== "buyer" && targetRole !== "seller") {
      return res.status(403).json({
        message: "Only buyer and seller accounts can be deleted.",
      });
    }

    await deleteUserAuthRecords(targetUser._id);
    const deleteResult = await users.deleteOne({ _id: targetUser._id });

    if (!deleteResult.deletedCount) {
      return res.status(404).json({ message: "User not found." });
    }

    return res.status(200).json({
      message: "User deleted successfully.",
      id: String(targetUser._id),
    });
  } catch (error) {
    console.error("Failed to delete admin user:", error);
    return res.status(500).json({ message: "Failed to delete user." });
  }
});

app.get("/api/admin/reviews", verifyJWT, requireRole("admin"), async (req, res) => {
  try {
    const adminAccount = await requireAdminByEmail(req.user.email);
    if (!adminAccount) {
      return res.status(403).json({ message: "Admin access required." });
    }

    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";
    const rawRating =
      typeof req.query.rating === "string"
        ? req.query.rating.trim().toLowerCase()
        : "all";
    const rating = rawRating || "all";

    if (!ADMIN_REVIEW_RATING_FILTERS.includes(rating)) {
      return res.status(400).json({
        message: "Rating must be one of: 1, 2, 3, 4, 5, all.",
      });
    }

    const { page, limit } = parseAdminPagination(req.query);
    const conditions = [];

    if (rating !== "all") {
      conditions.push({ rating: Number(rating) });
    }

    if (search) {
      const searchPattern = new RegExp(escapeRegex(search), "i");
      conditions.push({
        $or: [
          { productTitle: searchPattern },
          { buyerName: searchPattern },
          { buyerEmail: searchPattern },
          { comment: searchPattern },
        ],
      });
    }

    const filter =
      conditions.length === 0
        ? {}
        : conditions.length === 1
          ? conditions[0]
          : { $and: conditions };

    const [total, reviewList] = await Promise.all([
      reviews.countDocuments(filter),
      reviews
        .find(filter, {
          projection: {
            _id: 1,
            productId: 1,
            productTitle: 1,
            buyerName: 1,
            buyerEmail: 1,
            rating: 1,
            comment: 1,
            createdAt: 1,
          },
        })
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
    ]);

    return res.status(200).json({
      reviews: reviewList.map(serializeAdminReview),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    console.error("Failed to load admin reviews:", error);
    return res.status(500).json({ message: "Failed to load admin reviews." });
  }
});

app.delete("/api/admin/reviews/:id", verifyJWT, requireRole("admin"), async (req, res) => {
  try {
    const adminAccount = await requireAdminByEmail(req.user.email);
    if (!adminAccount) {
      return res.status(403).json({ message: "Admin access required." });
    }

    const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!ObjectId.isValid(id)) {
      return res.status(404).json({ message: "Review not found." });
    }

    const review = await reviews.findOne({ _id: new ObjectId(id) });
    if (!review) {
      return res.status(404).json({ message: "Review not found." });
    }

    const deleteResult = await reviews.deleteOne({ _id: review._id });
    if (!deleteResult.deletedCount) {
      return res.status(404).json({ message: "Review not found." });
    }

    const productId =
      review.productId !== null && review.productId !== undefined
        ? String(review.productId)
        : "";
    let productRating = 0;
    let productReviewCount = 0;

    if (productId && ObjectId.isValid(productId)) {
      const productObjectId = new ObjectId(productId);
      const [ratingAgg] = await reviews
        .aggregate([
          {
            $match: {
              productId: { $in: [productId, productObjectId] },
            },
          },
          {
            $group: {
              _id: null,
              averageRating: { $avg: "$rating" },
              reviewCount: { $sum: 1 },
            },
          },
        ])
        .toArray();

      productRating = Number((ratingAgg?.averageRating ?? 0).toFixed(2));
      productReviewCount = ratingAgg?.reviewCount ?? 0;

      await products.updateOne(
        { _id: productObjectId },
        {
          $set: {
            rating: productRating,
            reviewCount: productReviewCount,
            updatedAt: new Date(),
          },
        },
      );
    }

    return res.status(200).json({
      message: "Review deleted successfully.",
      id: String(review._id),
      productId,
      productRating,
      productReviewCount,
    });
  } catch (error) {
    console.error("Failed to delete admin review:", error);
    return res.status(500).json({ message: "Failed to delete review." });
  }
});

app.post("/api/checkout", verifyJWT, requireRole("buyer"), async (req, res) => {
  try {
    if (!stripe) {
      return res.status(500).json({ message: "Stripe is not configured on the server." });
    }

    const { productId } = req.body ?? {};
    const normalizedEmail = req.user.email;
    const normalizedProductId =
      typeof productId === "string" ? productId.trim() : "";

    const buyer = await users.findOne({ email: normalizedEmail });
    if (!buyer || String(buyer.role || "").trim().toLowerCase() !== "buyer") {
      return res.status(403).json({ message: "Only buyer accounts can purchase products." });
    }

    if (!ObjectId.isValid(normalizedProductId)) {
      return res.status(404).json({ message: "Product not found." });
    }

    const product = await products.findOne({
      _id: new ObjectId(normalizedProductId),
      status: "approved",
    });

    if (!product) {
      return res.status(404).json({ message: "Product not found or not approved." });
    }

    const existingOrder = await orders.findOne({
      buyerEmail: normalizedEmail,
      productId: String(product._id),
      status: "paid",
    });

    if (existingOrder) {
      return res.status(409).json({ message: "You already own this product." });
    }

    const unitAmount = Math.round(Number(product.price) * 100);
    if (!Number.isFinite(unitAmount) || unitAmount <= 0) {
      return res.status(400).json({ message: "Invalid product price." });
    }

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer_email: normalizedEmail,
      line_items: [
        {
          price_data: {
            currency: "usd",
            unit_amount: unitAmount,
            product_data: {
              name: product.title || "PixelMart Digital Asset",
              ...(isValidHttpUrl(product.image) ? { images: [product.image] } : {}),
            },
          },
          quantity: 1,
        },
      ],
      metadata: {
        productId: String(product._id),
        buyerEmail: normalizedEmail,
        sellerEmail: String(product.sellerEmail || "").trim().toLowerCase(),
      },
      success_url: `${CLIENT_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${CLIENT_URL}/products/${encodeURIComponent(String(product._id))}?canceled=1`,
    });

    return res.status(200).json({ url: session.url });
  } catch (error) {
    console.error("Failed to create checkout session:", error);
    return res.status(500).json({ message: "Failed to initiate Stripe checkout." });
  }
});

app.post("/api/checkout/verify", verifyJWT, requireRole("buyer"), async (req, res) => {
  try {
    if (!stripe) {
      return res.status(500).json({ message: "Stripe is not configured on the server." });
    }

    const buyerAccount = await requireBuyerByEmail(req.user.email);
    if (!buyerAccount) {
      return res.status(403).json({ message: "Buyer access required." });
    }

    const buyerEmail = String(buyerAccount.email || req.user.email || "")
      .trim()
      .toLowerCase();

    const rawSessionId = req.body?.sessionId;
    const sessionId =
      typeof rawSessionId === "string" ? rawSessionId.trim() : "";

    if (!sessionId) {
      return res.status(400).json({ message: "Checkout session ID is required." });
    }

    const session = await stripe.checkout.sessions.retrieve(sessionId);

    if (session.payment_status !== "paid") {
      return res.status(400).json({
        message: "Payment has not been completed.",
        paymentStatus: session.payment_status,
      });
    }

    const existingOrder = await orders.findOne({ stripeSessionId: session.id });
    if (existingOrder) {
      const orderBuyerEmail = String(existingOrder.buyerEmail || "")
        .trim()
        .toLowerCase();

      if (!orderBuyerEmail || orderBuyerEmail !== buyerEmail) {
        return res.status(403).json({
          message: "You do not have access to this order.",
        });
      }

      const existingProduct = ObjectId.isValid(existingOrder.productId)
        ? await products.findOne({ _id: new ObjectId(existingOrder.productId) })
        : null;
      const downloadFileUrl =
        existingProduct?.downloadFileUrl ?? existingProduct?.downloadUrl ?? "";
      return res.status(200).json({
        ...existingOrder,
        downloadFileUrl,
      });
    }

    const sessionBuyerEmail = String(
      session.metadata?.buyerEmail || session.customer_email || "",
    )
      .trim()
      .toLowerCase();

    if (!sessionBuyerEmail || sessionBuyerEmail !== buyerEmail) {
      return res.status(403).json({
        message: "This checkout session does not belong to your account.",
      });
    }

    const productId = String(session.metadata?.productId || "").trim();
    const sellerEmailMeta = String(session.metadata?.sellerEmail || "")
      .trim()
      .toLowerCase();

    if (!ObjectId.isValid(productId)) {
      return res.status(404).json({ message: "Purchased product not found." });
    }

    const product = await products.findOne({ _id: new ObjectId(productId) });
    if (!product) {
      return res.status(404).json({ message: "Purchased product not found." });
    }

    const buyer = buyerAccount;

    const amount = Number(
      (
        (session.amount_total ?? Math.round(Number(product.price) * 100)) / 100
      ).toFixed(2),
    );
    const commission = Number((amount * 0.1).toFixed(2));
    const sellerEarning = Number((amount - commission).toFixed(2));
    const downloadFileUrl =
      product.downloadFileUrl ?? product.downloadUrl ?? "";
    const now = new Date();

    const orderDoc = {
      productId: String(product._id),
      productTitle: product.title || "Untitled product",
      productImage: product.image || "",
      category: product.category || "",
      buyerId: buyer ? String(buyer._id) : "",
      buyerName: buyer?.name || "",
      buyerEmail,
      sellerId: product.sellerId || "",
      sellerName: product.sellerName || "",
      sellerEmail:
        sellerEmailMeta ||
        String(product.sellerEmail || "").trim().toLowerCase(),
      amount,
      commission,
      sellerEarning,
      currency: "usd",
      stripeSessionId: session.id,
      status: "paid",
      createdAt: now,
    };

    let insertedOrderId;
    try {
      const insertResult = await orders.insertOne(orderDoc);
      insertedOrderId = insertResult.insertedId;
    } catch (insertError) {
      if (insertError?.code === 11000) {
        const racedOrder = await orders.findOne({ stripeSessionId: session.id });
        if (racedOrder) {
          return res.status(200).json({
            ...racedOrder,
            downloadFileUrl,
          });
        }
      }
      throw insertError;
    }

    await Promise.all([
      payments
        .insertOne({
          orderId: String(insertedOrderId),
          productId: String(product._id),
          buyerEmail,
          sellerEmail: orderDoc.sellerEmail,
          amount,
          commission,
          sellerEarning,
          currency: "usd",
          stripeSessionId: session.id,
          status: "paid",
          createdAt: now,
        })
        .catch((err) => {
          if (err?.code !== 11000) throw err;
        }),
      products.updateOne({ _id: product._id }, { $inc: { totalSales: 1 } }),
    ]);

    return res.status(200).json({
      ...orderDoc,
      _id: insertedOrderId,
      downloadFileUrl,
    });
  } catch (error) {
    console.error("Failed to verify checkout session:", error);
    return res.status(500).json({ message: "Failed to verify payment session." });
  }
});

app.get("/api/orders/mine", verifyJWT, requireRole("buyer"), async (req, res) => {
  try {
    const buyerAccount = await requireBuyerByEmail(req.user.email);
    if (!buyerAccount) {
      return res.status(403).json({ message: "Buyer access required." });
    }

    const buyerEmail = String(buyerAccount.email || "").trim().toLowerCase();

    const buyerOrders = await orders
      .find({ buyerEmail, status: "paid" })
      .sort({ createdAt: -1, _id: -1 })
      .toArray();

    const productIds = buyerOrders
      .map((order) => order.productId)
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));

    const productDocs =
      productIds.length > 0
        ? await products.find({ _id: { $in: productIds } }).toArray()
        : [];

    const productMap = new Map(
      productDocs.map((doc) => [String(doc._id), doc]),
    );

    const enrichedOrders = buyerOrders.map((order) => {
      const matchedProduct = productMap.get(String(order.productId));
      return {
        ...order,
        productTitle:
          order.productTitle || matchedProduct?.title || "Untitled product",
        productImage: order.productImage || matchedProduct?.image || "",
        downloadFileUrl:
          matchedProduct?.downloadFileUrl ??
          matchedProduct?.downloadUrl ??
          "",
      };
    });

    return res.status(200).json(enrichedOrders);
  } catch (error) {
    console.error("Failed to load buyer orders:", error);
    return res.status(500).json({ message: "Failed to load orders." });
  }
});

app.post("/api/reviews", verifyJWT, requireRole("buyer"), async (req, res) => {
  try {
    const { productId, rating, comment } = req.body ?? {};
    const normalizedEmail = req.user.email;
    const normalizedProductId =
      typeof productId === "string" ? productId.trim() : "";
    const numericRating =
      typeof rating === "number" || typeof rating === "string"
        ? Number(rating)
        : Number.NaN;
    const normalizedComment =
      typeof comment === "string" ? comment.trim() : "";

    if (!ObjectId.isValid(normalizedProductId)) {
      return res.status(404).json({ message: "Product not found." });
    }

    if (
      !Number.isInteger(numericRating) ||
      numericRating < 1 ||
      numericRating > 5
    ) {
      return res
        .status(400)
        .json({ message: "Rating must be a whole number between 1 and 5." });
    }

    if (!normalizedComment) {
      return res.status(400).json({ message: "Comment is required." });
    }

    const buyer = await users.findOne({ email: normalizedEmail });
    if (
      !buyer ||
      String(buyer.role || "").trim().toLowerCase() !== "buyer"
    ) {
      return res
        .status(403)
        .json({ message: "Only buyer accounts can leave reviews." });
    }

    const product = await products.findOne({
      _id: new ObjectId(normalizedProductId),
      status: "approved",
    });
    if (!product) {
      return res.status(404).json({ message: "Product not found." });
    }

    const paidOrder = await orders.findOne({
      buyerEmail: normalizedEmail,
      productId: normalizedProductId,
      status: "paid",
    });
    if (!paidOrder) {
      return res.status(403).json({
        message: "Only buyers who purchased this product can leave a review.",
      });
    }

    const existingReview = await reviews.findOne({
      buyerEmail: normalizedEmail,
      productId: normalizedProductId,
    });
    if (existingReview) {
      return res
        .status(409)
        .json({ message: "You have already reviewed this product." });
    }

    const now = new Date();
    const reviewDoc = {
      productId: normalizedProductId,
      productTitle: product.title || "Untitled product",
      buyerName: buyer.name || "Verified Buyer",
      buyerEmail: normalizedEmail,
      rating: numericRating,
      comment: normalizedComment,
      createdAt: now,
    };

    let insertedId;
    try {
      const insertResult = await reviews.insertOne(reviewDoc);
      insertedId = insertResult.insertedId;
    } catch (insertError) {
      if (insertError?.code === 11000) {
        return res
          .status(409)
          .json({ message: "You have already reviewed this product." });
      }
      throw insertError;
    }

    const [ratingAgg] = await reviews
      .aggregate([
        { $match: { productId: normalizedProductId } },
        {
          $group: {
            _id: "$productId",
            averageRating: { $avg: "$rating" },
            reviewCount: { $sum: 1 },
          },
        },
      ])
      .toArray();

    const averageRating = Number((ratingAgg?.averageRating ?? 0).toFixed(2));
    const reviewCount = ratingAgg?.reviewCount ?? 0;

    await products.updateOne(
      { _id: product._id },
      {
        $set: {
          rating: averageRating,
          reviewCount,
          updatedAt: new Date(),
        },
      },
    );

    return res.status(201).json({
      ...reviewDoc,
      _id: insertedId,
      productRating: averageRating,
      productReviewCount: reviewCount,
    });
  } catch (error) {
    console.error("Failed to save review:", error);
    return res.status(500).json({ message: "Failed to save review." });
  }
});

app.get("/api/reviews/product/:productId", async (req, res) => {
  try {
    const productId =
      typeof req.params.productId === "string"
        ? req.params.productId.trim()
        : "";

    if (!ObjectId.isValid(productId)) {
      return res.status(404).json({ message: "Product not found." });
    }

    const product = await products.findOne(
      { _id: new ObjectId(productId) },
      { projection: { _id: 1 } },
    );
    if (!product) {
      return res.status(404).json({ message: "Product not found." });
    }

    const productReviews = await reviews
      .find({ productId }, { projection: { buyerEmail: 0 } })
      .sort({ createdAt: -1, _id: -1 })
      .toArray();

    return res.status(200).json(productReviews);
  } catch (error) {
    console.error("Failed to load product reviews:", error);
    return res.status(500).json({ message: "Failed to load product reviews." });
  }
});

app.get("/api/reviews/mine", verifyJWT, requireRole("buyer"), async (req, res) => {
  try {
    const normalizedEmail = req.user.email;

    const buyer = await users.findOne({ email: normalizedEmail });
    if (
      !buyer ||
      String(buyer.role || "").trim().toLowerCase() !== "buyer"
    ) {
      return res
        .status(403)
        .json({ message: "Only buyer accounts can view their reviews." });
    }

    const buyerReviews = await reviews
      .find({ buyerEmail: normalizedEmail })
      .sort({ createdAt: -1, _id: -1 })
      .toArray();

    return res.status(200).json(buyerReviews);
  } catch (error) {
    console.error("Failed to load buyer reviews:", error);
    return res.status(500).json({ message: "Failed to load your reviews." });
  }
});

app.patch("/api/reviews/:id", verifyJWT, requireRole("buyer"), async (req, res) => {
  try {
    const { rating, comment } = req.body ?? {};
    const normalizedEmail = req.user.email;

    const buyerAccount = await requireBuyerByEmail(normalizedEmail);
    if (!buyerAccount) {
      return res
        .status(403)
        .json({ message: "Only buyer accounts can edit reviews." });
    }

    const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!ObjectId.isValid(id)) {
      return res.status(404).json({ message: "Review not found." });
    }

    const review = await reviews.findOne({ _id: new ObjectId(id) });
    if (!review) {
      return res.status(404).json({ message: "Review not found." });
    }

    const reviewOwner =
      typeof review.buyerEmail === "string"
        ? review.buyerEmail.trim().toLowerCase()
        : "";
    if (reviewOwner !== normalizedEmail) {
      return res
        .status(403)
        .json({ message: "You can only edit your own review." });
    }

    const numericRating =
      typeof rating === "number" || typeof rating === "string"
        ? Number(rating)
        : Number.NaN;
    const normalizedComment =
      typeof comment === "string" ? comment.trim() : "";

    if (
      !Number.isInteger(numericRating) ||
      numericRating < 1 ||
      numericRating > 5
    ) {
      return res
        .status(400)
        .json({ message: "Rating must be a whole number between 1 and 5." });
    }

    if (!normalizedComment) {
      return res.status(400).json({ message: "Comment is required." });
    }

    const now = new Date();
    const updateResult = await reviews.updateOne(
      { _id: review._id },
      {
        $set: {
          rating: numericRating,
          comment: normalizedComment,
          updatedAt: now,
        },
      },
    );

    if (!updateResult.matchedCount) {
      return res.status(404).json({ message: "Review not found." });
    }

    const ratingSummary = await recalculateProductRatingSummary(
      review.productId,
    );
    const updatedReview = {
      _id: String(review._id),
      productId: ratingSummary.productId,
      productTitle:
        typeof review.productTitle === "string" ? review.productTitle : "",
      buyerName: typeof review.buyerName === "string" ? review.buyerName : "",
      buyerEmail: normalizedEmail,
      rating: numericRating,
      comment: normalizedComment,
      createdAt: review.createdAt ?? null,
      updatedAt: now,
    };

    return res.status(200).json({
      message: "Review updated successfully.",
      review: updatedReview,
      productRating: ratingSummary.productRating,
      productReviewCount: ratingSummary.productReviewCount,
    });
  } catch (error) {
    console.error("Failed to update buyer review:", error);
    return res.status(500).json({ message: "Failed to update review." });
  }
});

app.delete("/api/reviews/:id", verifyJWT, requireRole("buyer"), async (req, res) => {
  try {
    const normalizedEmail = req.user.email;

    const buyerAccount = await requireBuyerByEmail(normalizedEmail);
    if (!buyerAccount) {
      return res
        .status(403)
        .json({ message: "Only buyer accounts can delete reviews." });
    }

    const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!ObjectId.isValid(id)) {
      return res.status(404).json({ message: "Review not found." });
    }

    const review = await reviews.findOne({ _id: new ObjectId(id) });
    if (!review) {
      return res.status(404).json({ message: "Review not found." });
    }

    const reviewOwner =
      typeof review.buyerEmail === "string"
        ? review.buyerEmail.trim().toLowerCase()
        : "";
    if (reviewOwner !== normalizedEmail) {
      return res
        .status(403)
        .json({ message: "You can only delete your own review." });
    }

    const deleteResult = await reviews.deleteOne({ _id: review._id });
    if (!deleteResult.deletedCount) {
      return res.status(404).json({ message: "Review not found." });
    }

    const ratingSummary = await recalculateProductRatingSummary(
      review.productId,
    );

    return res.status(200).json({
      message: "Review deleted successfully.",
      id: String(review._id),
      ...ratingSummary,
    });
  } catch (error) {
    console.error("Failed to delete buyer review:", error);
    return res.status(500).json({ message: "Failed to delete review." });
  }
});

app.get("/api/wishlist/mine", verifyJWT, requireRole("buyer"), async (req, res) => {
  try {
    const normalizedEmail = req.user.email;

    const buyer = await users.findOne({ email: normalizedEmail });
    if (
      !buyer ||
      String(buyer.role || "").trim().toLowerCase() !== "buyer"
    ) {
      return res
        .status(403)
        .json({ message: "Only buyer accounts can view a wishlist." });
    }

    const wishlistIds = Array.isArray(buyer.wishlist)
      ? buyer.wishlist
          .map((id) => String(id))
          .filter((id) => ObjectId.isValid(id))
      : [];
    const uniqueIds = [...new Set(wishlistIds)];

    if (uniqueIds.length === 0) {
      return res.status(200).json([]);
    }

    const wishlistProducts = await products
      .find(
        {
          _id: { $in: uniqueIds.map((id) => new ObjectId(id)) },
          status: "approved",
        },
        {
          projection: {
            _id: 1,
            title: 1,
            category: 1,
            price: 1,
            image: 1,
            rating: 1,
            totalSales: 1,
            sellerName: 1,
          },
        },
      )
      .toArray();

    const productMap = new Map(
      wishlistProducts.map((product) => [String(product._id), product]),
    );

    return res
      .status(200)
      .json(uniqueIds.map((id) => productMap.get(id)).filter(Boolean));
  } catch (error) {
    console.error("Failed to load wishlist:", error);
    return res.status(500).json({ message: "Failed to load wishlist." });
  }
});

app.post("/api/wishlist/toggle", verifyJWT, requireRole("buyer"), async (req, res) => {
  try {
    const { productId } = req.body ?? {};
    const normalizedEmail = req.user.email;
    const normalizedProductId =
      typeof productId === "string" ? productId.trim() : "";

    if (!normalizedProductId) {
      return res.status(400).json({ message: "Product id is required." });
    }

    const buyer = await users.findOne({ email: normalizedEmail });
    if (
      !buyer ||
      String(buyer.role || "").trim().toLowerCase() !== "buyer"
    ) {
      return res
        .status(403)
        .json({ message: "Only buyer accounts can use the wishlist." });
    }

    if (!ObjectId.isValid(normalizedProductId)) {
      return res.status(404).json({ message: "Product not found." });
    }

    const productObjectId = new ObjectId(normalizedProductId);
    const canonicalProductId = productObjectId.toHexString();

    const product = await products.findOne({
      _id: productObjectId,
      status: "approved",
    });
    if (!product) {
      return res.status(404).json({ message: "Product not found." });
    }

    const currentWishlist = Array.isArray(buyer.wishlist)
      ? buyer.wishlist.map((id) => String(id))
      : [];
    const isWishlisted = currentWishlist.includes(canonicalProductId);

    if (isWishlisted) {
      await users.updateOne(
        { _id: buyer._id },
        {
          $pull: {
            wishlist: { $in: [canonicalProductId, productObjectId] },
          },
        },
      );
    } else {
      await users.updateOne(
        { _id: buyer._id },
        { $push: { wishlist: canonicalProductId } },
      );
    }

    const updatedBuyer = await users.findOne(
      { _id: buyer._id },
      { projection: { wishlist: 1 } },
    );
    const wishlist = Array.isArray(updatedBuyer?.wishlist)
      ? updatedBuyer.wishlist.map((id) => String(id))
      : [];

    return res.status(200).json({
      wishlisted: !isWishlisted,
      wishlist,
    });
  } catch (error) {
    console.error("Failed to update wishlist:", error);
    return res.status(500).json({ message: "Failed to update wishlist." });
  }
});

app.post("/api/seller-applications", verifyJWT, requireRole("buyer"), async (req, res) => {
  try {
    const { shopName, description, portfolioUrl } = req.body ?? {};
    const normalizedEmail = req.user.email;
    const normalizedShopName =
      typeof shopName === "string" ? shopName.trim() : "";
    const normalizedDescription =
      typeof description === "string" ? description.trim() : "";
    const normalizedPortfolioUrl =
      typeof portfolioUrl === "string" ? portfolioUrl.trim() : "";

    if (!normalizedShopName) {
      return res.status(400).json({ message: "Shop name is required." });
    }

    if (!normalizedDescription) {
      return res.status(400).json({ message: "Description is required." });
    }

    if (
      normalizedPortfolioUrl &&
      !isValidHttpUrl(normalizedPortfolioUrl)
    ) {
      return res
        .status(400)
        .json({ message: "Portfolio URL must be a valid http(s) URL." });
    }

    const applicant = await users.findOne({ email: normalizedEmail });
    if (!applicant) {
      return res
        .status(403)
        .json({ message: "Only buyer accounts can apply to become a seller." });
    }

    const existingApplication = await sellerApplications.findOne({
      applicantEmail: normalizedEmail,
      status: { $in: ["pending", "approved"] },
    });
    if (existingApplication) {
      return res.status(409).json({
        message:
          "You already have a pending or approved seller application.",
      });
    }

    if (String(applicant.role || "").trim().toLowerCase() !== "buyer") {
      return res
        .status(403)
        .json({ message: "Only buyer accounts can apply to become a seller." });
    }

    const applicationDoc = {
      applicantName: applicant.name || "PixelMart Buyer",
      applicantEmail: normalizedEmail,
      shopName: normalizedShopName,
      description: normalizedDescription,
      portfolioUrl: normalizedPortfolioUrl,
      status: "pending",
      createdAt: new Date(),
    };

    const result = await sellerApplications.insertOne(applicationDoc);

    return res.status(201).json({
      ...applicationDoc,
      _id: result.insertedId,
    });
  } catch (error) {
    console.error("Failed to submit seller application:", error);
    return res
      .status(500)
      .json({ message: "Failed to submit seller application." });
  }
});

app.get("/api/seller-applications/mine", verifyJWT, requireRole("buyer"), async (req, res) => {
  try {
    const buyerAccount = await requireBuyerByEmail(req.user.email);
    if (!buyerAccount) {
      return res.status(403).json({ message: "Buyer access required." });
    }

    const applicantEmail = String(buyerAccount.email || "")
      .trim()
      .toLowerCase();

    const application = await sellerApplications.findOne(
      { applicantEmail },
      { sort: { createdAt: -1, _id: -1 } },
    );

    return res.status(200).json(application);
  } catch (error) {
    console.error("Failed to load seller application:", error);
    return res
      .status(500)
      .json({ message: "Failed to load seller application." });
  }
});

app.get("/api/admin/seller-applications", verifyJWT, requireRole("admin"), async (req, res) => {
  try {
    const adminAccount = await requireAdminByEmail(req.user.email);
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
    const applications = await sellerApplications
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .toArray();

    return res.status(200).json(applications);
  } catch (error) {
    console.error("Failed to load seller applications:", error);
    return res
      .status(500)
      .json({ message: "Failed to load seller applications." });
  }
});

app.patch("/api/admin/seller-applications/:id/status", verifyJWT, requireRole("admin"), async (req, res) => {
  try {
    const adminAccount = await requireAdminByEmail(req.user.email);
    if (!adminAccount) {
      return res.status(403).json({ message: "Admin access required." });
    }

    const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
    const nextStatus =
      typeof req.body?.status === "string"
        ? req.body.status.trim().toLowerCase()
        : "";

    if (!ADMIN_PRODUCT_MUTATION_STATUSES.includes(nextStatus)) {
      return res
        .status(400)
        .json({ message: "Status must be either approved or rejected." });
    }

    if (!ObjectId.isValid(id)) {
      return res.status(404).json({ message: "Application not found." });
    }

    const application = await sellerApplications.findOne({
      _id: new ObjectId(id),
    });
    if (!application) {
      return res.status(404).json({ message: "Application not found." });
    }

    const updatedApplication = await sellerApplications.findOneAndUpdate(
      { _id: application._id },
      { $set: { status: nextStatus, updatedAt: new Date() } },
      { returnDocument: "after" },
    );

    if (nextStatus === "approved") {
      await users.updateOne(
        { email: application.applicantEmail },
        { $set: { role: "seller" } },
      );
    }

    return res.status(200).json(updatedApplication ?? {
      ...application,
      status: nextStatus,
    });
  } catch (error) {
    console.error("Failed to update seller application status:", error);
    return res
      .status(500)
      .json({ message: "Failed to update seller application status." });
  }
});

async function requireSellerByEmail(rawEmail) {
  const normalizedEmail =
    typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";

  if (!normalizedEmail) {
    return null;
  }

  const account = await users.findOne({ email: normalizedEmail });

  if (!account || String(account.role || "").trim().toLowerCase() !== "seller") {
    return null;
  }

  return account;
}

app.get("/api/seller/sales", verifyJWT, requireRole("seller"), async (req, res) => {
  try {
    const sellerAccount = await requireSellerByEmail(req.user.email);
    if (!sellerAccount) {
      return res.status(403).json({ message: "Seller access required." });
    }

    const sellerEmail = String(sellerAccount.email || "").trim().toLowerCase();
    const sales = await orders
      .find({ sellerEmail, status: "paid" })
      .sort({ createdAt: -1, _id: -1 })
      .toArray();

    return res.status(200).json(sales);
  } catch (error) {
    console.error("Failed to load seller sales:", error);
    return res.status(500).json({ message: "Failed to load seller sales." });
  }
});

app.get("/api/seller/earnings", verifyJWT, requireRole("seller"), async (req, res) => {
  try {
    const sellerAccount = await requireSellerByEmail(req.user.email);
    if (!sellerAccount) {
      return res.status(403).json({ message: "Seller access required." });
    }

    const sellerEmail = String(sellerAccount.email || "").trim().toLowerCase();
    const [aggResult] = await orders
      .aggregate([
        { $match: { sellerEmail, status: "paid" } },
        {
          $facet: {
            summary: [
              {
                $group: {
                  _id: null,
                  totalSalesCount: { $sum: 1 },
                  grossAmount: { $sum: { $ifNull: ["$amount", 0] } },
                  totalCommission: { $sum: { $ifNull: ["$commission", 0] } },
                  totalSellerEarning: {
                    $sum: { $ifNull: ["$sellerEarning", 0] },
                  },
                },
              },
              {
                $project: {
                  _id: 0,
                  totalSalesCount: 1,
                  grossAmount: { $round: ["$grossAmount", 2] },
                  totalCommission: { $round: ["$totalCommission", 2] },
                  totalSellerEarning: { $round: ["$totalSellerEarning", 2] },
                },
              },
            ],
            bestSeller: [
              {
                $group: {
                  _id: "$productId",
                  productTitle: { $first: "$productTitle" },
                  productImage: { $first: "$productImage" },
                  salesCount: { $sum: 1 },
                  grossAmount: { $sum: { $ifNull: ["$amount", 0] } },
                  totalEarning: {
                    $sum: { $ifNull: ["$sellerEarning", 0] },
                  },
                },
              },
              { $sort: { salesCount: -1, totalEarning: -1, productTitle: 1 } },
              { $limit: 1 },
              {
                $project: {
                  _id: 0,
                  productId: "$_id",
                  productTitle: 1,
                  productImage: 1,
                  salesCount: 1,
                  grossAmount: { $round: ["$grossAmount", 2] },
                  totalEarning: { $round: ["$totalEarning", 2] },
                },
              },
            ],
          },
        },
      ])
      .toArray();

    const summary = aggResult?.summary?.[0] ?? {
      totalSalesCount: 0,
      grossAmount: 0,
      totalCommission: 0,
      totalSellerEarning: 0,
    };
    const bestSellingProduct = aggResult?.bestSeller?.[0] ?? null;

    return res.status(200).json({
      ...summary,
      bestSellingProduct,
    });
  } catch (error) {
    console.error("Failed to load seller earnings:", error);
    return res.status(500).json({ message: "Failed to load seller earnings." });
  }
});

app.get("/api/seller/reviews", verifyJWT, requireRole("seller"), async (req, res) => {
  try {
    const sellerAccount = await requireSellerByEmail(req.user.email);
    if (!sellerAccount) {
      return res.status(403).json({ message: "Seller access required." });
    }

    const sellerEmail = String(sellerAccount.email || "").trim().toLowerCase();
    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";
    const rawRating =
      typeof req.query.rating === "string"
        ? req.query.rating.trim().toLowerCase()
        : "all";
    const rating = rawRating || "all";

    if (!ADMIN_REVIEW_RATING_FILTERS.includes(rating)) {
      return res.status(400).json({
        message: "Rating must be one of: 1, 2, 3, 4, 5, all.",
      });
    }

    const { page, limit } = parseAdminPagination(req.query);
    const sellerProducts = await products
      .find(
        { sellerEmail, status: { $ne: "deleted" } },
        { projection: { _id: 1, title: 1, image: 1, thumbnail: 1 } },
      )
      .toArray();

    if (sellerProducts.length === 0) {
      return res.status(200).json({
        reviews: [],
        total: 0,
        page,
        limit,
        totalPages: 0,
      });
    }

    const productMap = new Map(
      sellerProducts.map((product) => [String(product._id), product]),
    );
    const productIdValues = sellerProducts.flatMap((product) => [
      String(product._id),
      product._id,
    ]);
    const conditions = [{ productId: { $in: productIdValues } }];

    if (rating !== "all") {
      conditions.push({ rating: Number(rating) });
    }

    if (search) {
      const searchPattern = new RegExp(escapeRegex(search), "i");
      const matchingProductIds = sellerProducts
        .filter((product) =>
          searchPattern.test(
            typeof product.title === "string" ? product.title : "",
          ),
        )
        .flatMap((product) => [String(product._id), product._id]);
      const searchConditions = [
        { productTitle: searchPattern },
        { buyerName: searchPattern },
        { buyerEmail: searchPattern },
        { comment: searchPattern },
      ];
      if (matchingProductIds.length > 0) {
        searchConditions.push({ productId: { $in: matchingProductIds } });
      }
      conditions.push({ $or: searchConditions });
    }

    const filter =
      conditions.length === 1 ? conditions[0] : { $and: conditions };

    const [total, reviewList] = await Promise.all([
      reviews.countDocuments(filter),
      reviews
        .find(filter, {
          projection: {
            _id: 1,
            productId: 1,
            productTitle: 1,
            buyerName: 1,
            buyerEmail: 1,
            rating: 1,
            comment: 1,
            createdAt: 1,
          },
        })
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
    ]);

    const serializedReviews = reviewList.map((review) => {
      const productId =
        review.productId !== null && review.productId !== undefined
          ? String(review.productId)
          : "";
      const product = productMap.get(productId);
      const productTitle =
        typeof product?.title === "string" && product.title.trim()
          ? product.title
          : typeof review.productTitle === "string"
            ? review.productTitle
            : "";
      const productThumbnail =
        typeof product?.image === "string" && product.image.trim()
          ? product.image
          : typeof product?.thumbnail === "string" && product.thumbnail.trim()
            ? product.thumbnail
            : "";
      const numericRating = Number(review.rating);

      return {
        _id: String(review._id),
        productId,
        productTitle,
        productThumbnail,
        buyerName:
          typeof review.buyerName === "string" ? review.buyerName : "",
        buyerEmail:
          typeof review.buyerEmail === "string" ? review.buyerEmail : "",
        rating: Number.isFinite(numericRating) ? numericRating : 0,
        comment: typeof review.comment === "string" ? review.comment : "",
        createdAt: review.createdAt ?? null,
      };
    });

    return res.status(200).json({
      reviews: serializedReviews,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    console.error("Failed to load seller reviews:", error);
    return res.status(500).json({ message: "Failed to load seller reviews." });
  }
});

async function requireBuyerByEmail(rawEmail) {
  const normalizedEmail =
    typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";

  if (!normalizedEmail) {
    return null;
  }

  const account = await users.findOne({ email: normalizedEmail });

  if (!account || String(account.role || "").trim().toLowerCase() !== "buyer") {
    return null;
  }

  return account;
}

app.get("/api/dashboard/buyer", verifyJWT, requireRole("buyer"), async (req, res) => {
  try {
    const buyerAccount = await requireBuyerByEmail(req.user.email);
    if (!buyerAccount) {
      return res.status(403).json({ message: "Buyer access required." });
    }

    const buyerEmail = String(buyerAccount.email || "").trim().toLowerCase();
    const wishlistIds = Array.isArray(buyerAccount.wishlist)
      ? [
          ...new Set(
            buyerAccount.wishlist
              .map((id) => String(id).trim())
              .filter((id) => ObjectId.isValid(id)),
          ),
        ]
      : [];
    const recentFirstWishlistIds = wishlistIds
      .slice()
      .reverse()
      .map((id) => new ObjectId(id));

    const [orderDashboard, buyerReviewsCount, wishlistDashboard] =
      await Promise.all([
        orders
          .aggregate([
            { $match: { buyerEmail, status: "paid" } },
            {
              $facet: {
                summary: [
                  {
                    $group: {
                      _id: null,
                      totalPaidOrders: { $sum: 1 },
                      totalSpent: { $sum: { $ifNull: ["$amount", 0] } },
                    },
                  },
                  {
                    $project: {
                      _id: 0,
                      totalPaidOrders: 1,
                      totalSpent: { $round: ["$totalSpent", 2] },
                    },
                  },
                ],
                recentOrders: [
                  { $sort: { createdAt: -1, _id: -1 } },
                  { $limit: 5 },
                  {
                    $project: {
                      _id: 1,
                      productId: 1,
                      productTitle: 1,
                      productImage: 1,
                      category: 1,
                      amount: 1,
                      status: 1,
                      createdAt: 1,
                    },
                  },
                ],
              },
            },
          ])
          .toArray(),
        reviews.countDocuments({ buyerEmail }),
        products
          .aggregate([
            {
              $match: {
                _id: { $in: recentFirstWishlistIds },
                status: "approved",
              },
            },
            {
              $facet: {
                count: [{ $count: "count" }],
                recentWishlistProducts: [
                  {
                    $addFields: {
                      __wishlistOrder: {
                        $indexOfArray: [recentFirstWishlistIds, "$_id"],
                      },
                    },
                  },
                  { $sort: { __wishlistOrder: 1 } },
                  { $limit: 4 },
                  {
                    $project: {
                      _id: 1,
                      title: 1,
                      image: 1,
                      category: 1,
                      price: 1,
                      rating: 1,
                      totalSales: 1,
                      sellerName: 1,
                    },
                  },
                ],
              },
            },
          ])
          .toArray(),
      ]);

    const orderData = orderDashboard[0] ?? {};
    const orderSummary = orderData.summary?.[0] ?? {};
    const wishlistData = wishlistDashboard[0] ?? {};

    return res.status(200).json({
      totalPaidOrders: orderSummary.totalPaidOrders ?? 0,
      totalSpent: orderSummary.totalSpent ?? 0,
      wishlistCount: wishlistData.count?.[0]?.count ?? 0,
      reviewsCount: buyerReviewsCount,
      recentOrders: orderData.recentOrders ?? [],
      recentWishlistProducts: wishlistData.recentWishlistProducts ?? [],
    });
  } catch (error) {
    console.error("Failed to load buyer dashboard:", error);
    return res.status(500).json({ message: "Failed to load buyer dashboard." });
  }
});

app.get("/api/dashboard/seller", verifyJWT, requireRole("seller"), async (req, res) => {
  try {
    const sellerAccount = await requireSellerByEmail(req.user.email);
    if (!sellerAccount) {
      return res.status(403).json({ message: "Seller access required." });
    }

    const sellerEmail = String(sellerAccount.email || "").trim().toLowerCase();

    const [productDashboard, salesDashboard] = await Promise.all([
      products
        .aggregate([
          { $match: { sellerEmail, status: { $ne: "deleted" } } },
          {
            $facet: {
              summary: [
                {
                  $group: {
                    _id: null,
                    totalProducts: { $sum: 1 },
                    approvedProducts: {
                      $sum: {
                        $cond: [{ $eq: ["$status", "approved"] }, 1, 0],
                      },
                    },
                    pendingProducts: {
                      $sum: {
                        $cond: [{ $eq: ["$status", "pending"] }, 1, 0],
                      },
                    },
                    rejectedProducts: {
                      $sum: {
                        $cond: [{ $eq: ["$status", "rejected"] }, 1, 0],
                      },
                    },
                    averageProductRating: {
                      $avg: { $ifNull: ["$rating", 0] },
                    },
                  },
                },
                {
                  $project: {
                    _id: 0,
                    totalProducts: 1,
                    approvedProducts: 1,
                    pendingProducts: 1,
                    rejectedProducts: 1,
                    averageProductRating: {
                      $round: ["$averageProductRating", 2],
                    },
                  },
                },
              ],
              topProduct: [
                { $sort: { totalSales: -1, createdAt: -1, _id: -1 } },
                { $limit: 1 },
                {
                  $project: {
                    _id: 1,
                    title: 1,
                    image: 1,
                    category: 1,
                    price: 1,
                    totalSales: 1,
                    rating: 1,
                    status: 1,
                  },
                },
              ],
            },
          },
        ])
        .toArray(),
      orders
        .aggregate([
          { $match: { sellerEmail, status: "paid" } },
          {
            $facet: {
              summary: [
                {
                  $group: {
                    _id: null,
                    paidSalesCount: { $sum: 1 },
                    grossSales: { $sum: { $ifNull: ["$amount", 0] } },
                    totalEarning: {
                      $sum: { $ifNull: ["$sellerEarning", 0] },
                    },
                  },
                },
                {
                  $project: {
                    _id: 0,
                    paidSalesCount: 1,
                    grossSales: { $round: ["$grossSales", 2] },
                    totalEarning: { $round: ["$totalEarning", 2] },
                  },
                },
              ],
              recentSales: [
                { $sort: { createdAt: -1, _id: -1 } },
                { $limit: 5 },
                {
                  $project: {
                    _id: 1,
                    productId: 1,
                    productTitle: 1,
                    productImage: 1,
                    buyerName: 1,
                    buyerEmail: 1,
                    amount: 1,
                    commission: 1,
                    sellerEarning: 1,
                    status: 1,
                    createdAt: 1,
                  },
                },
              ],
            },
          },
        ])
        .toArray(),
    ]);

    const productData = productDashboard[0] ?? {};
    const productSummary = productData.summary?.[0] ?? {};
    const salesData = salesDashboard[0] ?? {};
    const salesSummary = salesData.summary?.[0] ?? {};

    return res.status(200).json({
      totalProducts: productSummary.totalProducts ?? 0,
      approvedProducts: productSummary.approvedProducts ?? 0,
      pendingProducts: productSummary.pendingProducts ?? 0,
      rejectedProducts: productSummary.rejectedProducts ?? 0,
      paidSalesCount: salesSummary.paidSalesCount ?? 0,
      grossSales: salesSummary.grossSales ?? 0,
      totalEarning: salesSummary.totalEarning ?? 0,
      averageProductRating: productSummary.averageProductRating ?? 0,
      recentSales: salesData.recentSales ?? [],
      topProduct: productData.topProduct?.[0] ?? null,
    });
  } catch (error) {
    console.error("Failed to load seller dashboard:", error);
    return res.status(500).json({ message: "Failed to load seller dashboard." });
  }
});

if (!process.env.VERCEL) {
  ensureDatabaseReady()
    .then(() => {
      app.listen(port, () => {
        console.log(`Server is running on port ${port}`);
      });
    })
    .catch((error) => {
      console.error("Failed to start server:", error?.message || error);
      process.exit(1);
    });
}

export default app;