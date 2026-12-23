# AutoSphere API

REST API for **AutoSphere**, a car marketplace with a customer storefront and an admin dashboard. It handles the catalogue, carts and checkout, Stripe and cash-on-delivery payments, coupons, PDF invoices, order emails, reviews and storefront content.

**Live API:** [api-autosphere.onrender.com/api/v1/health](https://api-autosphere.onrender.com/api/v1/health)
&nbsp;·&nbsp; **Storefront:** [autosphere-6smm.onrender.com](https://autosphere-6smm.onrender.com)
&nbsp;·&nbsp; **Frontend repo:** [car-store-client](https://github.com/arfan-ahmed-shohag/car-store-client)

> The API runs on Render's free tier. After a quiet period, the first request can take up to a minute while the service wakes up.

![NestJS](https://img.shields.io/badge/NestJS-12-E0234E?logo=nestjs&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-7-2D3748?logo=prisma&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Neon-4169E1?logo=postgresql&logoColor=white)
![Stripe](https://img.shields.io/badge/Stripe-Checkout-635BFF?logo=stripe&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Render-2496ED?logo=docker&logoColor=white)

## Features

**Catalogue**
- Every product is sold through colour **variants**. Each variant has its own stock, SKU and image gallery.
- Filtering, search, sorting and pagination.
- Product comparison and similar products.
- Brands, categories, colours, features and other options are database rows that admins manage.
- Every product has USD and BDT prices. A live USD→BDT exchange rate is used, with a fallback when it can't be fetched.

**Orders and payments**
- Every price comes from the database, never from the client. Running deals are included.
- `POST /orders/quote` previews the total, including the coupon and the delivery fee.
- Order creation is idempotent (send an `Idempotency-Key` header).
- Payment by **Stripe Checkout** or **cash on delivery**.
- Each order gets at most one Stripe session. Webhooks are verified, and duplicate events are dropped.
- Stock is reserved when the order is placed. If an unpaid order expires, a sweeper puts the stock back.
- Fulfilment goes `PROCESSING → SHIPPED → DELIVERED`. Cancelling a paid order refunds it through Stripe.
- **Coupons**: percentage (with an optional cap) or a fixed amount in each currency. A coupon can have a minimum order, a start and end date and a usage limit, and can be limited to one car.
- The **delivery fee** and the available payment methods are set in admin checkout settings.

**After the order**
- **PDF invoices** (pdfkit) with the store logo. Customers download their own; admins can download any.
- **Branded HTML emails** (nodemailer): order updates with a progress bar, the invoice attached when an order is confirmed, and password reset.
- **Verified-purchase reviews**: only a customer whose order was delivered can review that car. Each customer can review a product once.
- A list of delivered cars the customer hasn't reviewed yet.

**Accounts**
- Customer profile with an avatar upload.
- Saved addresses, with location lists for Bangladesh and other countries.
- A wishlist that merges the guest list in at sign-in.
- Customer and admin dashboards with figures and charts.
- Admins manage users and admin accounts, contact messages and home page content (hero slides, promotions, deals).

## Tech stack

| Area | Tools |
| --- | --- |
| Framework | NestJS 12, TypeScript |
| Database | PostgreSQL on Neon, Prisma 7 with `@prisma/adapter-pg` |
| Auth | JWT access tokens, rotating refresh tokens in an httpOnly cookie, argon2id |
| Payments | Stripe Checkout and webhooks |
| Files | Cloudinary signed browser uploads |
| Email and PDF | nodemailer, pdfkit |
| Validation | class-validator DTOs, zod for environment variables |
| Security | helmet, @nestjs/throttler, CORS allowlist |
| Jobs | @nestjs/schedule (expired-order sweeper) |
| Tests | Jest |
| Deploy | Docker on Render |

## Getting started

Requirements: Node.js 20 or later, a PostgreSQL database (a free [Neon](https://neon.tech) project works), and Stripe and Cloudinary accounts. Test-mode keys are fine.

```bash
git clone https://github.com/arfan-ahmed-shohag/Car-Store-server.git
cd Car-Store-server
npm install
cp .env.example .env          # fill in the values (see below)
npm run prisma:deploy         # create the tables
npm run db:seed               # demo catalogue, home content and the admin account
npm run start:dev             # http://localhost:5000/api/v1
```

In development, the interactive API docs are at `http://localhost:5000/api/docs`.

### Environment variables

All of them are listed, with comments, in [`.env.example`](.env.example). The app checks them at startup and stops with a clear message if one is missing or invalid.

| Variable | Purpose |
| --- | --- |
| `PORT`, `NODE_ENV`, `TRUST_PROXY` | Server settings. Set `TRUST_PROXY=1` behind Render's proxy. |
| `CLIENT_URL`, `CORS_ORIGINS` | Storefront URL used in emails and links, and the allowed browser origins. |
| `DATABASE_URL`, `DIRECT_URL` | Neon's pooled connection string (used by the app) and its direct one (used by migrations). Both need `?sslmode=require`. |
| `JWT_ACCESS_SECRET`, `JWT_ACCESS_TTL`, `REFRESH_TOKEN_TTL_DAYS` | Token settings. |
| `COOKIE_SECURE`, `COOKIE_SAMESITE`, `COOKIE_DOMAIN` | Refresh cookie. Leave `COOKIE_SAMESITE` empty and it becomes `none` on HTTPS, which a storefront on another domain needs. |
| `LOGIN_MAX_ATTEMPTS`, `LOGIN_LOCK_MINUTES` | Per-account lockout. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `CHECKOUT_EXPIRES_MINUTES` | Stripe. |
| `EXCHANGE_RATE_FALLBACK_BDT` | Taka per dollar when the live rate can't be fetched. |
| `CLOUDINARY_*` | Cloudinary account and upload folder. |
| `SMTP_*`, `MAIL_FROM` | Outgoing email. Leave `SMTP_HOST` empty in development and emails are printed to the log. |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | The admin account the seed creates. |

### Stripe

1. Put the secret key (Developers → API keys) in `STRIPE_SECRET_KEY`.
2. Add a webhook endpoint at `https://<api-host>/api/v1/payments/stripe/webhook` and subscribe it to these events:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `checkout.session.expired`
   - `charge.refunded`

   Put the endpoint's signing secret in `STRIPE_WEBHOOK_SECRET`.
3. To receive webhooks locally, run `stripe listen --forward-to localhost:5000/api/v1/payments/stripe/webhook` and use the `whsec_...` value it prints.

Stripe accepts at most 999,999.99 per charge. Because of that limit, the most expensive cars can only be paid for in USD.

### Cloudinary

The browser uploads images straight to Cloudinary, using a signature from `GET /admin/uploads/signature?folder=products` (or the avatar signature for customers). The API stores only URLs. It accepts only URLs from its own Cloudinary folder, or bundled `/images/...` storefront files.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run start:dev` | Start with reload on file changes |
| `npm run build` / `npm start` | Generate the Prisma client and compile, then run `dist/main.js` |
| `npm run typecheck` | Check types with TypeScript |
| `npm test` / `npm run test:e2e` | Unit tests / end-to-end tests |
| `npm run prisma:migrate` | Create a migration in development |
| `npm run prisma:deploy` | Apply pending migrations |
| `npm run db:seed` | Add the demo catalogue, content and admin account (cars that already exist are skipped) |
| `npm run prisma:studio` | Browse the database |

## Response format

Every response uses the same envelope. Paged lists add `meta`.

```json
{ "success": true, "message": "OK", "data": {}, "meta": { "page": 1, "limit": 12, "total": 40, "totalPage": 4 } }
{ "success": false, "message": "Invalid email or password", "errors": ["..."] }
```

## Endpoints

All routes are under `/api/v1`.

| Area | Endpoints |
| --- | --- |
| Auth | `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/forgot-password`, `POST /auth/reset-password/verify`, `POST /auth/reset-password`, `GET /auth/me`, `PATCH /auth/change-password` |
| Profile | `PATCH /users/me`, `GET /users/me/dashboard`, `/users/me/addresses` (CRUD, `POST /:id/default`), `/users/me/wishlist` (`GET`, `PUT/DELETE /:productId`, `POST /merge`), `GET /uploads/avatar-signature` |
| Catalogue | `GET /catalog/options`, `GET /products`, `GET /products/compare`, `GET /products/:idOrSlug`, `GET /products/:idOrSlug/similar` |
| Reviews | `GET /products/:idOrSlug/reviews`, `GET /products/:id/reviews/eligibility`, `POST /products/:id/reviews`, `GET /reviews/my`, `GET /reviews/pending`, `PATCH /reviews/:id`, `DELETE /reviews/:id` |
| Checkout | `GET /checkout/options`, `POST /orders/quote`, `POST /orders` (`Idempotency-Key`), `GET /orders/checkout-result?session_id=` |
| Orders | `GET /orders/my`, `GET /orders/:id`, `GET /orders/:id/invoice`, `POST /orders/:id/pay`, `POST /orders/:id/cancel` |
| Locations | `GET /locations/countries`, `/regions`, `/cities`, `/areas`, `/post-offices` |
| Content and forms | `GET /content/home`, `POST /contact`, `POST /newsletter` |
| Payments | `POST /payments/stripe/webhook` |
| Health | `GET /health` (API and database), `GET /health/live` (process only) |
| Admin | `/admin/dashboard`, `/admin/products`, `/admin/catalog/options`, `/admin/orders` (status, cancel and refund, invoice), `/admin/coupons`, `/admin/checkout-settings`, `/admin/users`, `/admin/reviews`, `/admin/content/*`, `/admin/contact-messages`, `/admin/exchange-rate`, `/admin/uploads/signature` |

`GET /products` filters:

- `search`
- `brand`, `model`, `bodyType`, `fuelType`, `category`, `warranty`, `condition`, `color`: option slugs, repeated or comma-separated
- `availability`: `in-stock` or `out-of-stock`
- `currency` (`USD` or `BDT`) with `minPrice` and `maxPrice`
- `featured`, `explore`
- `sort`: `newest`, `price-asc`, `price-desc`, `year-desc`, `mileage-asc`, `rating-desc`, `name-asc` or `popular`
- `page` and `limit` (at most 50)

## Design notes

**One payment per order.** `Payment.orderId` is unique, and the Stripe Checkout Session is created with the idempotency key `checkout:<orderId>`. Repeated or simultaneous requests therefore get the same session. The session expires when the order does. Marking an order paid is a conditional `UNPAID → PAID` update. Processed webhook event IDs are stored, and a payment for an order that can't accept it is refunded automatically.

**Stock.** Placing an order reserves stock with a conditional decrement (`stock >= qty`), so the last car can't be sold twice. Cancellation, expiry (the sweeper runs every 5 minutes), a failed payment or a refund each return the stock exactly once.

**Security.**
- **Queries:** parameterised Prisma queries only. Raw SQL uses the `$queryRaw` tagged template, never `$queryRawUnsafe`, and sort fields come from an allowlist.
- **Brute force:** rate limits per IP (120/min overall; 5/min for login and register). An account locks after 5 wrong passwords. Unknown emails still run a password hash, so response times don't reveal which emails exist.
- **Sessions:** passwords are hashed with argon2id. Access tokens are short-lived JWTs, checked on every request against the user's status and token version. Refresh tokens rotate, are stored hashed, and live in an httpOnly cookie. Reusing an old refresh token revokes that whole chain of sessions. Changing a password or blocking a user revokes all sessions.
- **Authorization:** guards apply globally (`@Public()` opts a route out; `@Roles('ADMIN')` restricts it). Customers see only their own orders, invoices and reviews; any other ID returns 404.
- **Input:** DTOs are validated with whitelisting, so unknown fields are rejected. Bodies are capped at 100 kb. helmet and a CORS allowlist are on, and the cookie endpoints check the request's `Origin`.

**Performance.**
- Lists are single Prisma queries with batched relations, so there are no N+1 queries.
- Ratings, stock and sales counters are stored on the product, and dashboards aggregate in SQL.
- Pagination is capped, and image bytes never pass through the API.
- Set `PRISMA_LOG_QUERIES=true` to log every query.

The rate limiter keeps its counts in memory, per process. If you run more than one instance, switch it to a Redis store. The per-account login lock is stored in the database, so it already works across instances.

## Docker and Render

```bash
docker build -t autosphere-api .
docker run --env-file .env -p 5000:5000 autosphere-api
```

When the container starts, it applies pending migrations (`prisma migrate deploy`) and then starts the API. Set `RUN_MIGRATIONS=false` to skip the migrations. The image has a health check on `/api/v1/health`.

To deploy on Render, create a **Web Service** from this repo with **Runtime: Docker**:

- **Health check path:** `/api/v1/health`. Render sets `PORT` itself.
- **Environment variables:** everything in `.env.example`, plus `NODE_ENV=production`, `TRUST_PROXY=1` and `COOKIE_SECURE=true`. Set `CLIENT_URL` and `CORS_ORIGINS` to the storefront URL.
- **Stripe webhook:** `https://<service>.onrender.com/api/v1/payments/stripe/webhook`.

## Project structure

```
src/
  auth/         sign-in, refresh tokens, password reset
  catalog/      catalogue options (brands, colours, features, ...)
  products/     products, variants, comparison
  orders/       orders, quotes, checkout settings, invoices, order emails
  payments/     Stripe Checkout and webhooks
  coupons/      coupons
  reviews/      verified-purchase reviews
  users/        profile, addresses, admin user management
  wishlist/     saved cars
  content/      home page hero, promotions, deals
  dashboard/    customer and admin dashboard figures
  locations/    country, region, city and area lists
  mail/         SMTP transport and the email layout
  common/       decorators, exception filter, response envelope, money and brand helpers
prisma/         schema, migrations, seed
```

## Author

**Arfan Ahmed** · [arfanahmed.tech](https://arfanahmed.tech) · [GitHub](https://github.com/arfan-ahmed-shohag)
