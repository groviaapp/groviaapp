# Grovia

**Grovia** is a full-stack community, social feed, messaging, events, and creator platform built with **Express 5**, **EJS**, **Bootstrap 5**, **MongoDB (Mongoose)**, **Cloudflare R2**, and **Pusher Channels** — installable as a **Progressive Web App (PWA)** and ready for **Vercel** deployment.

## Features

- **Feeds, Stories & Discovery**: Algorithmic + location-aware feed (`For You`, `Classic`, `Discovery Posts`, `Videos`, `Events Feed`), interactive 24-hour Stories (`zuck.js`) with per-user viewed state rings, inline Suggested Stories, nested comments, multi-reaction picker, polls, questions, bookmarks, reposts, and infinite scroll.
- **Profiles & Social Graph**: Editable profile, About/Work/Education/Interests CRUD, privacy lock, connections/friends, "People You May Know", mutual connections, Activity timeline, and Celebrations (birthdays & anniversaries).
- **Communities, Pages & Events**: Public/private Groups with moderator approvals and member management, Pages with follower insights, Events with interactive map pin & distance tracking, RSVP (`Going` / `Interested`), and Albums (`GLightbox`).
- **Real-Time Messaging & Calls (Pusher + WebRTC)**: Live 1-on-1 and group chats, image/file attachments, shared posts/events, typing indicators, read receipts, online presence, archive/mute/unread controls, and multi-member WebRTC audio/video calling.
- **Notifications & Multilingual UI (`EN` / `FR`)**: Coalesced real-time notifications, English/French interface toggle, and automatic bidirectional post/comment/message translation.
- **Sponsored Ads & Paystack Checkout**: Campaign builder, post boosting, geo/all-audience targeting, usage-based budget pacing, and Paystack payment integration.
- **Admin & RBAC Control Plane (`/admin`)**: Role-based access control (`user`, `editor`, `moderator`, `admin`, `super_admin`), moderation reports queue, user/group/page/category/CMS CRUD, sponsored ad review, storage cleanup, platform feature switches, broadcast alerts, and audit logs.
- **PWA & Vercel Serverless Ready**: Installable manifest (`public/manifest.webmanifest`), offline-capable Service Worker (`public/sw.js`), cached MongoDB cold-start handling (`api/index.js`), and hourly Vercel cron cleanup (`/api/cron/cleanup`).

## Tech Stack

- **Backend**: Node.js (`>=20`), Express 5, `express-session` + `connect-mongo`, Helmet, CSRF protection, Zod validation
- **Frontend**: EJS templates, Bootstrap 5, Inter font, light/dark/auto themes, `Choices.js`, `Dropzone`, `Flatpickr`, `GLightbox`, `Plyr`, `Tiny Slider`, `Zuck.js`
- **Database**: MongoDB / MongoDB Atlas (`mongoose`)
- **Object Storage**: Cloudflare R2 (`@aws-sdk/client-s3` + presigned PUT uploads + SHA-256 deduplication + range streaming)
- **Real-Time**: Pusher Channels (`pusher` / `pusher-js`) + WebRTC peer signaling
- **Payments**: Paystack

## Project Structure

```text
api/index.js         # Vercel serverless entrypoint
config/              # Environment config, DB connection, R2 client, Pusher, i18n, RBAC permissions
controllers/         # SSR & API controllers
jobs/                # Orphaned media & 24h expired story cleanup jobs
middleware/          # Auth, RBAC, CSRF, rate limiting, validation, maintenance mode
models/              # Mongoose schemas & indexes
public/              # Static assets, CSS (style.css, color.css), JS, PWA manifest & sw.js, Grovia logos
routes/              # /, /auth, /api, /admin, /pusher
scripts/             # seed.js, dev-local.js, verify-app.js, test-local-e2e.js
services/            # Feed ranker, recommendations, R2 media, notifications, messaging, translation, Paystack, admin
utils/               # Sanitization, crypto, helpers
views/               # EJS pages & shared partials
vercel.json          # Vercel build, rewrites, and cron config
```

## Quick Start (Local)

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Create `.env` from `.env.example`**:
   ```bash
   cp .env.example .env
   ```
   Fill in `SESSION_SECRET`, `TWO_FACTOR_ENCRYPTION_KEY`, `CRON_SECRET`, `MONGODB_URI`, `R2_*`, and `PUSHER_*`.

3. **Seed initial data (run once against your database)**:
   ```bash
   npm run seed
   ```

4. **Run the app**:
   ```bash
   # Connected to your configured .env MongoDB:
   npm start

   # Or self-contained local dev server (spins up local MongoMemoryServer automatically):
   npm run dev:local
   ```
   Open `http://localhost:3000`.

## Seeded Demo Member Accounts

| Role | Email | Password |
| :--- | :--- | :--- |
| Member | `chidinma@mygrovia.com` | `Social@1234` |
| Member | `kofi@mygrovia.com` | `Social@1234` |

*(You can also sign up for a new account at `/sign-up`. Administrative accounts are initialized separately during seeding.)*

## Environment Variables (`.env` / Vercel)

| Variable | Description |
| :--- | :--- |
| `NODE_ENV` | `development` locally, `production` on Vercel |
| `PORT` | Local HTTP port (`3000`, unused on Vercel) |
| `APP_URL` | Full public URL without trailing slash (e.g. `https://mygrovia.com`) |
| `SESSION_SECRET` | 64-char random hex secret for session cookies |
| `TWO_FACTOR_ENCRYPTION_KEY` | 64-char hex (32-byte) key for 2FA secret encryption |
| `CRON_SECRET` | Bearer secret protecting `/api/cron/cleanup` |
| `MONGODB_URI` | MongoDB Atlas connection string (`mongodb+srv://...`) |
| `R2_ACCOUNT_ID` | Cloudflare Account ID |
| `R2_ACCESS_KEY_ID` | Cloudflare R2 S3 Access Key ID |
| `R2_SECRET_ACCESS_KEY` | Cloudflare R2 S3 Secret Access Key |
| `R2_BUCKET_NAME` | R2 bucket name (e.g. `babagang-media`) |
| `R2_PUBLIC_URL` | Public `r2.dev` or custom CDN URL (no trailing slash) |
| `R2_ENDPOINT` | `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com` |
| `PUSHER_APP_ID`, `PUSHER_KEY`, `PUSHER_SECRET`, `PUSHER_CLUSTER` | Pusher Channels app credentials (enable Client Events in Pusher settings) |
| `PAYSTACK_PUBLIC_KEY`, `PAYSTACK_SECRET_KEY` | Optional Paystack keys (also editable in `/admin`) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Optional SMTP email configuration |
| `GOOGLE_MAPS_API_KEY` | Optional server-side Maps geocoding key |

## Deploying to Vercel

1. Push the repository to GitHub (`.env`, `node_modules`, and `.local-mongo-data` are excluded by `.gitignore`).
2. Import the repository at `vercel.com/new` (Framework Preset: **Other**).
3. Add all production environment variables from `.env.example` under **Project Settings -> Environment Variables**.
4. Ensure MongoDB Atlas **Network Access** allows `0.0.0.0/0` and your R2 bucket CORS policy allows your live domain (`GET`, `PUT`, `HEAD`).
5. Deploy! `vercel.json` routes dynamic requests to `api/index.js` and schedules `/api/cron/cleanup` hourly.

## Verification Scripts

```bash
node scripts/verify-app.js       # RBAC, routes, auth redirects, API 401/CSRF 403, 404 checks
node scripts/test-local-e2e.js   # Full end-to-end test suite using isolated MongoMemoryServer
```
