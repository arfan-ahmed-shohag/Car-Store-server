# AutoSphere API

REST API for the AutoSphere car marketplace: NestJS 12, Prisma 7, PostgreSQL (Neon), Stripe Checkout, Cloudinary.

## Quick start

```bash
npm install
cp .env.example .env                 # fill in the values (see below)
npx prisma migrate deploy            # create the tables
npm run db:seed                      # demo catalogue, home content, admin account
npm run start:dev                    # http://localhost:5000/api/v1
```

Interactive API docs (development only): `http://localhost:5000/api/docs`.

### Database (Neon)

Neon gives two connection strings. Put the **pooled** one (host contains `-pooler`) in `DATABASE_URL`; the app uses it. Put the **direct** one in `DIRECT_URL`; Prisma Migrate uses it. Both need `?sslmode=require`.

### Stripe

1. Put the secret key from the Stripe dashboard (Developers → API keys) in `STRIPE_SECRET_KEY`.
2. Webhook endpoint: `https://<api-host>/api/v1/payments/stripe/webhook`. Subscribe to:
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`.
   Put the endpoint's signing secret in `STRIPE_WEBHOOK_SECRET`.
3. To test locally, run `stripe listen --forward-to localhost:5000/api/v1/payments/stripe/webhook` and use the `whsec_...` it prints.

Stripe accepts at most 999,999.99 per charge in USD or BDT. Larger orders are refused with a message asking the customer to contact the store.

### Cloudinary

Admins upload images from the browser straight to Cloudinary using a signature from `GET /admin/uploads/signature?folder=products`. The API stores only URLs, and accepts only URLs from `res.cloudinary.com/<cloud>/…/<CLOUDINARY_FOLDER>/…` (or bundled `/images/...` storefront files).

## Docker and Render

```bash
docker build -t autosphere-api .
docker run --env-file .env -p 5000:5000 autosphere-api
```

When the container starts, it applies pending migrations (`prisma migrate deploy`), then starts the API. Set `RUN_MIGRATIONS=false` to skip that step. The image has a health check on `/api/v1/health`.

Health endpoints (public, not rate limited):

- `GET /api/v1/health`: the API is up **and** the database answers within 4 s. Returns the database latency and uptime, or 503 `Database unavailable`.
- `GET /api/v1/health/live`: the process is running. It doesn't touch the database.

To deploy on Render, create a **Web Service** from this repo with **Runtime: Docker**:

- **Health check path:** `/api/v1/health`. Render sets `PORT` for you.
- **Environment variables:** everything in `.env.example`, plus:
  - `NODE_ENV=production`
  - `TRUST_PROXY=1` (Render runs a proxy in front of the app)
  - `CLIENT_URL` and `CORS_ORIGINS` set to the storefront URL, for example `https://autosphere-web.onrender.com`
- **Stripe:** point the webhook at `https://<service>.onrender.com/api/v1/payments/stripe/webhook`.

## Response format

```json
{ "success": true, "message": "OK", "data": { }, "meta": { "page": 1, "limit": 12, "total": 40, "totalPage": 4 } }
{ "success": false, "message": "Invalid email or password", "errors": ["..."] }
```

## Endpoints (prefix `/api/v1`)

| Area | Endpoints |
| --- | --- |
| Auth | `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh` (cookie), `POST /auth/logout`, `GET /auth/me`, `PATCH /auth/change-password` |
| Profile | `PATCH /users/me`, `GET /users/me/dashboard`, `GET /uploads/avatar-signature` |
| Catalogue | `GET /catalog/options`, `GET /products`, `GET /products/:idOrSlug`, `GET /products/:idOrSlug/similar`, `GET /products/:idOrSlug/reviews` |
| Home | `GET /content/home` |
| Orders | `POST /orders` (`Idempotency-Key` header), `GET /orders/my`, `GET /orders/:id`, `POST /orders/:id/pay`, `POST /orders/:id/cancel`, `GET /orders/checkout-result?session_id=` |
| Reviews | `POST /products/:id/reviews`, `GET /reviews/my`, `PATCH /reviews/:id`, `DELETE /reviews/:id` |
| Public forms | `POST /contact`, `POST /newsletter` |
| Stripe | `POST /payments/stripe/webhook` |
| Admin | `/admin/dashboard`, `/admin/users`, `/admin/catalog/options`, `/admin/products`, `/admin/orders`, `/admin/reviews`, `/admin/content/*`, `/admin/contact-messages`, `/admin/uploads/signature` |

Product list filters: `search`, `brand`, `model`, `bodyType`, `fuelType`, `category`, `warranty`, `condition`, `color` (option slugs, repeat or comma-separate), `availability=in-stock|out-of-stock`, `currency=USD|BDT` with `minPrice`/`maxPrice`, `featured`, `explore`, `sort=newest|price-asc|price-desc|year-desc|mileage-asc|rating-desc|name-asc|popular`, `page`, `limit` (max 50).

## How the important parts work

**Variants.** A product is sold through colour variants. Each variant has its own stock, SKU and ordered image list. Product cards return every active colour with its swatch and images, so the storefront swaps images when the colour changes.

**One payment per order.** `Payment.orderId` is unique. The Stripe Checkout Session is created with the idempotency key `checkout:<orderId>`, so repeated or concurrent requests get the same session. The session expires with the order. `UNPAID → PAID` is a conditional update, processed webhook event ids are stored, and any payment that arrives for an order that cannot accept it is refunded automatically.

**Stock.** Placing an order reserves stock with a conditional decrement (`stock >= qty`), so the last car cannot be sold twice. Cancel, expiry (a sweeper runs every 5 minutes), failed payment or refund return the stock exactly once.

**Security.**
- SQL injection: Prisma's parameterised queries only. Raw SQL uses the `$queryRaw` tagged template; `$queryRawUnsafe` is never used. Sort fields are whitelisted.
- Brute force: per-IP rate limits (global 120/min; login and register 5/min). The account locks after 5 failed passwords. Unknown emails still run a hash check, so response timing does not reveal which emails exist.
- Auth: argon2id hashes. 15-minute JWTs are checked against the user's status and token version on every request. Refresh tokens are rotated httpOnly cookies, stored hashed; reusing an old one revokes the session family.
- Authorization: global guards (`@Public()` opts out, `@Roles('ADMIN')`). Owners only see their own orders and reviews; other ids return 404.
- Input: whitelisting validation (unknown fields rejected), 100 kb body limit, helmet, CORS allowlist, Origin check on cookie endpoints.

**Performance and memory.**
- N+1: every list is one Prisma query with batched relations. Ratings, stock and sales counters are denormalised. Dashboards aggregate in SQL. Set `PRISMA_LOG_QUERIES=true` to see each statement.
- Memory: one PrismaClient with a bounded pool, one Stripe client, capped pagination, bounded cron batches, and image bytes never pass through the API.

The in-memory rate limiter counts per process. If you run more than one instance, switch to a Redis throttler store. The per-account login lock is stored in the database, so it works across instances.
