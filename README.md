# PixelMart — Server

Express.js REST API and MongoDB backend for **PixelMart**, a multi-vendor digital-products marketplace. Handles product catalog queries, Better Auth JWT verification, role-based access control, Stripe Checkout creation and server-side payment verification (USD, 10% platform commission / 90% seller net), reviews, wishlists, seller applications, admin moderation/analytics, and the Gemini AI Product Finder.

---

## Tech Stack

- **Runtime & Framework:** Node.js (ESM), Express 5 (`express`, `cors`, `dotenv`)
- **Database:** MongoDB official driver (`mongodb`) — `pixelmartdb` database
- **Auth & JWT Verification:** `jose` (`createRemoteJWKSet` + `jwtVerify` against Better Auth JWKS)
- **Payments:** Stripe (`stripe`) — USD Checkout Sessions + server-side verification
- **AI:** Google Gemini (`@google/genai`) — server-side only

---

## Getting Started

### Prerequisites

- Node.js 20+
- MongoDB Atlas credentials for the shared `pixelmartdb` database
- Running PixelMart Next.js client (exposes `/api/auth/jwks` for JWT verification)

### Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create your environment file from the example:

   ```bash
   cp .env.example .env
   ```

3. Fill in `.env` with your MongoDB credentials, `CLIENT_URL`, `STRIPE_SECRET_KEY`, and `GEMINI_API_KEY`.
4. Start the server:

   ```bash
   node index.js
   ```

   The API listens on `http://localhost:5000` (or `process.env.PORT`).

---

## Environment Variables

| Variable | Required | Description | Example / Default |
| --- | --- | --- | --- |
| `PORT` | Optional | Port for the Express server | `5000` |
| `CLIENT_URL` | Yes (prod) | Frontend base URL used for JWKS (`CLIENT_URL/api/auth/jwks`), JWT `issuer`/`audience`, and Stripe `success_url`/`cancel_url` | `http://localhost:3000` |
| `DB_USER` | Yes | MongoDB Atlas username | `your_mongodb_username` |
| `DB_PASSWORD` | Yes | MongoDB Atlas password | `your_mongodb_password` |
| `STRIPE_SECRET_KEY` | Yes (for checkout) | Stripe secret key (never exposed to the client) | `sk_test_your_key` |
| `GEMINI_API_KEY` | Yes (for AI Finder) | Google Gemini API key (used server-side only in `POST /api/ai/chat`) | `your_gemini_api_key` |
| `GEMINI_MODEL` | Optional | Gemini model ID override | `gemini-3.5-flash-lite` |

---

## Scripts

| Script | Command | Description |
| --- | --- | --- |
| `start` (manual) | `node index.js` | Run the Express server (`package.json` currently has only the default `test` placeholder script) |

---

## Architecture & Security

### JWT Verification & Role Middleware

- `verifyJWT` extracts the `Authorization: Bearer <token>` header and verifies the token using `jose` (`createRemoteJWKSet` pointing to `${CLIENT_URL}/api/auth/jwks`) with `issuer` and `audience` matched to `CLIENT_URL`.
- Valid tokens populate `req.user = { id, email, role }`. Missing, invalid, or expired tokens return `401`.
- `requireRole(...roles)` enforces role-based access (`buyer`, `seller`, `admin`) and returns `403` when unauthorized. Ownership checks use `req.user.email` alongside defense-in-depth `user` collection lookups.

### MongoDB Collections, Aggregations & Indexes

- Collections in `pixelmartdb`: `user` (managed by Better Auth), `products`, `orders`, `payments`, `reviews`, `sellerApplications`.
- **Aggregations:** Dashboard overviews (`GET /api/dashboard/buyer`, `GET /api/dashboard/seller`), seller earnings (`GET /api/seller/earnings`), homepage sections (`GET /api/home`), product rating recalculation, and admin stats/30-day revenue chart (`GET /api/admin/stats`, `GET /api/admin/revenue-chart`) use MongoDB aggregation pipelines (`$facet`, `$group`, `$avg`, `$dateToString`).
- **Indexes:** Created on startup across `products` (`category`, `status`, `createdAt`, `totalSales`, `{ sellerEmail, status }`, `{ status, featured, createdAt }`), `orders` (unique sparse `stripeSessionId`, `{ buyerEmail, productId }`, `{ buyerEmail, status, createdAt }`, `{ sellerEmail, status, createdAt }`, `{ status, createdAt }`, `createdAt`), `payments` (unique sparse `stripeSessionId`, `{ status, createdAt }`, `{ buyerEmail, createdAt }`, `{ sellerEmail, createdAt }`), `user` (`createdAt`, `{ role, createdAt }`), `reviews` (`{ productId, createdAt }`, unique `{ buyerEmail, productId }`, `createdAt`, `{ rating, createdAt }`), and `sellerApplications` (`{ applicantEmail, status }`, `{ status, createdAt }`).

### Stripe Checkout & Commission Math

- `POST /api/checkout` (Buyer) creates a Stripe Checkout session in **USD** using the database product price (never trusting client prices).
- `POST /api/checkout/verify` retrieves the session directly from Stripe (`stripe.checkout.sessions.retrieve`), verifies `payment_status === "paid"`, prevents duplicate fulfillment via `stripeSessionId`, records `orders` and `payments` with **10% platform commission** and **90% seller net earning**, increments `products.totalSales`, and returns `downloadFileUrl`.
- Public product routes (`GET /api/home`, `GET /api/products`, `GET /api/products/:id`) explicitly project out `downloadFileUrl` and `downloadUrl`.

### Gemini AI Product Finder (Server-Side Only)

- `GEMINI_API_KEY` is read exclusively on the server in `POST /api/ai/chat`. The endpoint fetches up to 30 approved products (without download URLs), prompts Gemini to recommend up to 4 matching products in JSON, and returns only verified catalog items.

---

## Main Route Groups

- **Health & Homepage:** `GET /`, `GET /api/home`
- **AI Chat:** `POST /api/ai/chat`
- **Products:**
  - Public: `GET /api/products` (search, category, `minPrice`/`maxPrice`, `minRating`, sort, pagination), `GET /api/products/:id`
  - Seller (`verifyJWT`, `requireRole("seller")`): `GET /api/products/mine`, `GET /api/products/mine/:id`, `POST /api/products`, `PATCH /api/products/:id`, `DELETE /api/products/:id`
- **Checkout & Orders:**
  - `POST /api/checkout` (Buyer), `POST /api/checkout/verify`, `GET /api/orders/mine` (Buyer)
- **Reviews:**
  - Public: `GET /api/reviews/product/:productId`
  - Buyer: `POST /api/reviews`, `GET /api/reviews/mine`, `PATCH /api/reviews/:id`, `DELETE /api/reviews/:id`
- **Wishlist:**
  - Buyer: `GET /api/wishlist/mine`, `POST /api/wishlist/toggle`
- **Seller Applications & Seller Analytics:**
  - Buyer: `POST /api/seller-applications`, `GET /api/seller-applications/mine`
  - Seller: `GET /api/seller/sales`, `GET /api/seller/earnings`, `GET /api/seller/reviews`, `GET /api/dashboard/seller`
- **Buyer Dashboard:**
  - Buyer: `GET /api/dashboard/buyer`
- **Admin (`verifyJWT`, `requireRole("admin")`):**
  - Stats & Analytics: `GET /api/admin/stats`, `GET /api/admin/revenue-chart`
  - Products: `GET /api/admin/products`, `PATCH /api/admin/products/:id/status`, `PATCH /api/admin/products/:id/featured`, `DELETE /api/admin/products/:id`
  - Users: `GET /users`, `GET /api/admin/users`, `PATCH /api/admin/users/:id/role`, `DELETE /api/admin/users/:id`
  - Seller Applications: `GET /api/admin/seller-applications`, `PATCH /api/admin/seller-applications/:id/status`
  - Orders & Payments: `GET /api/admin/orders`, `GET /api/admin/payments`
  - Reviews: `GET /api/admin/reviews`, `DELETE /api/admin/reviews/:id`
