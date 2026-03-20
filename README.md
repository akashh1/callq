# CallIQ — AI-Powered Call Intelligence Platform

A complete, production-quality platform for analyzing sales call recordings using AI. Built for the CP Prompt-X Hackathon.

## Features

- 🎤 **Audio Upload**: Drag-and-drop audio file upload (MP3, MP4, WAV, M4A, WebM)
- 🗣️ **AI Transcription**: Powered by OpenAI Whisper
- 📊 **Comprehensive Analysis**: GPT-4o analyzes calls for:
  - Overall quality score (0-10)
  - Sentiment analysis (positive/neutral/negative)
  - Agent performance metrics (5 dimensions)
  - Speaker talk time percentages
  - Discovery questionnaire coverage
  - Keywords and action items
  - Positive and negative observations
- 📈 **Analytics Dashboard**: Aggregate statistics and call history
- 🎨 **Liquid Glass UI**: Beautiful Apple-inspired glass morphism design
- ⚡ **Real-time Progress**: Server-Sent Events for live analysis updates

## Tech Stack

- **Frontend**: Angular 17+ (standalone components, no NgModules)
- **Backend**: Node.js 20 + Express 4 + TypeScript (strict mode)
- **Database**: PostgreSQL (via `pg` Pool)
- **AI**: OpenAI API (Whisper-1 + GPT-4o)
- **File Upload**: Multer
- **Real-time**: Server-Sent Events (SSE)

## Prerequisites

- Node.js 20+
- PostgreSQL database
- OpenAI API key
- npm or yarn

## Setup Instructions

### 1. Clone and Install Dependencies

```bash
# Install root dependencies
npm install

# Install server dependencies
cd server && npm install

# Install client dependencies
cd ../client && npm install
```

### 2. Database Setup

Create a PostgreSQL database and run the schema:

```bash
# Set your DATABASE_URL environment variable
export DATABASE_URL="postgresql://user:password@host:5432/calliq"

# Run the schema
cd server
psql $DATABASE_URL -f src/db/schema.sql

# If you created the database earlier and need the transcript timeline column:
psql $DATABASE_URL -f src/db/migration_add_transcript_segments.sql

# Customer Q&A pairs column (for existing DBs created before this feature):
psql $DATABASE_URL -f src/db/migration_add_customer_qa_pairs.sql

# Reviewer notes + reviewed timestamp (dashboard queue & PATCH /calls/:id):
psql $DATABASE_URL -f src/db/migration_add_call_review_fields.sql

# Failure log text for failed analyses (UI + debugging):
psql $DATABASE_URL -f src/db/migration_add_failure_reason.sql
```

### 3. Environment Configuration

Create a `.env` file in the root directory (copy from `.env.example`):

```bash
cp .env.example .env
```

Edit `.env` with your values:

```env
DATABASE_URL=postgresql://user:password@host:5432/calliq
OPENAI_API_KEY=sk-your-openai-key
PORT=3000
CLIENT_URL=http://localhost:4200
NODE_ENV=development
UPLOAD_DIR=./uploads
MAX_FILE_SIZE_MB=100
```

### 4. Run the Application

From the root directory:

```bash
# Development mode (runs both server and client)
npm run dev
```

This will start:
- **Backend API**: http://localhost:3000
- **Frontend App**: http://localhost:4200

Or run separately:

```bash
# Terminal 1: Backend
npm run dev:server

# Terminal 2: Frontend
npm run dev:client
```

## Project Structure

```
calliq/
├── client/                 # Angular 17+ frontend
│   ├── src/
│   │   ├── app/
│   │   │   ├── core/services/    # HTTP services
│   │   │   ├── shared/components/ # Reusable components
│   │   │   └── features/          # Feature modules
│   │   └── styles/                # Global styles
│   └── angular.json
│
├── server/                 # Express backend
│   ├── src/
│   │   ├── db/            # Database schema and pool
│   │   ├── routes/        # API routes
│   │   ├── services/      # Business logic (AI pipeline)
│   │   ├── middleware/    # Express middleware
│   │   └── types/         # TypeScript interfaces
│   └── package.json
│
├── uploads/                # Audio file storage
├── .env.example
└── package.json            # Root scripts
```

## Authentication

- Set `ADMIN_USERNAME`, `ADMIN_PASSWORD`, and `JWT_SECRET` in `.env` (see `.env.example`). Defaults: `admin` / `admin@123`.
- Sign in at `/login`. The API returns a JWT; the Angular app stores it and sends `Authorization: Bearer <token>` on requests.
- SSE progress uses `?token=<jwt>` because `EventSource` cannot set headers.

## API Endpoints

All endpoints are under `/api/v1/`:

- `POST /api/v1/auth/login` - Body: `{ "username", "password" }` → `{ token }` (public)
- `POST /api/v1/calls/upload` - Upload audio file *(requires JWT)*
- `GET /api/v1/calls` - Paginated list with filters (`search`, `status`, `sentiment`, `minScore`, `maxScore`, `needsReview`, `negativeSentiment`, `dateFrom`, `dateTo`, `reviewed`, `sort`, `order`, `page`, `pageSize`) → `{ items, total, page, pageSize }` *(requires JWT)*
- `GET /api/v1/calls/:id` - Get call details *(requires JWT)*
- `PATCH /api/v1/calls/:id` - Body `{ "reviewer_notes"?: string, "reviewed"?: boolean }` — returns updated call *(requires JWT)*
- `POST /api/v1/calls/:id/retry` - Re-run analysis for a **failed** call (audio must still exist on disk) → `{ callId }` *(requires JWT)*
- `DELETE /api/v1/calls/:id` - Delete call *(requires JWT)*
- `GET /api/v1/calls/:id/progress` - SSE progress stream *(requires JWT or `?token=` query)*
- `GET /api/v1/dashboard/stats` - Dashboard statistics *(requires JWT)*

## Build for Production

```bash
# Build both server and client
npm run build

# Server output: server/dist/
# Client output: client/dist/browser/
```

## Deployment

### Frontend (Vercel)
- Build command: `npm run build:client`
- Output directory: `client/dist/browser`
- Routes: All routes → `index.html` (configured in `vercel.json`)

### Backend (Railway)
- Build command: `npm run build:server`
- Start command: `node dist/index.js` (configured in `Procfile`)
- Set environment variables in Railway dashboard

## Development Notes

- **OpenAI prompts (backend) & runtime logs**: [`docs/PROMPT_LOG.md`](docs/PROMPT_LOG.md).
- **Your Cursor chat prompts (all windows)**: [`docs/CURSOR_USER_PROMPT_LOG.md`](docs/CURSOR_USER_PROMPT_LOG.md) — refresh with `node scripts/extract-cursor-user-prompts.mjs`.
- **All user prompts (typo-corrected list)**: [`docs/USER_PROMPTS_ALL_CORRECTED.md`](docs/USER_PROMPTS_ALL_CORRECTED.md).
- **Judges copy (prompts only, numbered)**: [`docs/JUDGES_USER_PROMPTS.md`](docs/JUDGES_USER_PROMPTS.md).
- **TypeScript**: Strict mode enabled everywhere
- **Angular**: Standalone components only (no NgModules)
- **Error Handling**: Centralized error middleware
- **File Upload**: Max 100MB, saved to `./uploads`
- **CORS**: Configured for localhost:4200 in dev, production URL in prod

## License

Built for CP Prompt-X Hackathon | Commerce Pundit
