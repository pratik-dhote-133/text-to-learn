# Text-to-Learn: AI‑Powered Course Generator

**Text-to-Learn** is a full‑stack, AI‑driven learning platform that turns any topic you provide into a structured, interactive curriculum. The system generates a multi‑module course, lesson content, YouTube video suggestions, quizzes, and tracks your progress.

---

## Key Features

- **AI‑generated curriculum** – 4 modules with 4 lessons each, plus a final assessment, generated on‑demand via Google Gemini.
- **Progress tracking** – lesson completion, quiz scores, and overall course progress persisted per user.
- **Google OAuth & JWT auth** – secure authentication with email/password and Google Sign‑In.
- **YouTube integration** – relevant educational videos are fetched automatically for each lesson.
- **Responsive UI** – built with React + Vite, includes a visual learning roadmap and printable PDF export.
- **Rate‑limiting & concurrency locks** – protects AI usage and prevents duplicate generation requests.

---

## Tech Stack

| Layer | Technology |
|-------|-------------|
| Frontend | **React**, **Vite**, **Vanilla CSS**, **Prism** for code highlighting |
| Backend | **Node.js**, **Express**, **MongoDB Atlas**, **Mongoose**, **JSON Web Tokens**, **Google OAuth** |
| AI | **Google Gemini 2.5 Flash** (via `@google/generative-ai`) |
| Video | **YouTube Data API v3** |
| Email | **Resend** (transactional email service) |
| Dev tools | **Jest**, **Supertest**, **GitHub Actions CI**, **Vercel** (frontend), **Render** (backend) |

---

## Repository Structure

```text
text-to-learn/
├─ client/                 # React + Vite frontend
│  ├─ src/
│  │  ├─ components/      # UI components (Sidebar, LessonRenderer, etc.)
│  │  ├─ context/         # AuthContext
│  │  ├─ pages/           # Home, CoursePage, ModulePage, LessonPage, Login, Signup, ForgotPassword
│  │  ├─ utils/api.js     # API helper with base URL
│  │  └─ ...
│  ├─ vite.config.js
│  └─ package.json
├─ server/                 # Express backend
│  ├─ config/db.js        # MongoDB connection
│  ├─ controllers/        # authController.js, courseController.js
│  ├─ middleware/         # authMiddleware.js, rateLimiter.js
│  ├─ models/             # User.js, Course.js
│  ├─ routes/             # authRoutes.js, courseRoutes.js, debugRoutes.js
│  ├─ services/           # aiService.js, youtubeService.js, emailService.js
│  └─ server.js
├─ .github/workflows/ci.yml
├─ .gitignore
└─ README.md
```

---

## Prerequisites & Local Setup

1. **Node.js** (v20 or later) & **npm**
2. **MongoDB Atlas** account (free tier is fine)
3. **Google Gemini API key**
4. **YouTube Data API key**
5. **Google OAuth client ID** (for Google Sign‑In)
6. **Resend API key** (for verification/welcome emails)

### Environment Variables
Create a `server/.env` (backend) and `client/.env` (frontend) based on the following templates. **Do not commit these files** – they are ignored by `.gitignore`.

#### Backend (`server/.env`)
```
PORT=3000
JWT_SECRET=<your‑jwt‑secret>
GEMINI_API_KEY=<google‑gemini‑api‑key>
YOUTUBE_API_KEY=<youtube‑data‑api‑key>
GOOGLE_CLIENT_ID=<google‑oauth‑client‑id>
RESEND_API_KEY=<resend‑api‑key>
EMAIL_FROM=onboarding@resend.dev   # must be a verified domain for Resend
FRONTEND_URL=http://localhost:5173
MONGODB_URI=<mongodb‑connection‑string>
```

#### Frontend (`client/.env`)
```
VITE_API_BASE_URL=http://localhost:3000   # backend URL for local dev
```

---

## Configuration Details

- **MongoDB** – update `MONGODB_URI` with your Atlas connection string. The `User` and `Course` schemas are defined in `server/models/`.
- **Gemini** – the AI service lives in `server/services/aiService.js`. `maxOutputTokens` is set to `1500` to allow full course structures.
- **Google OAuth** – `authController.googleAuth` verifies the ID token using `google-auth-library`.
- **Resend** – email templates are in `server/services/emailService.js`. In development, if `RESEND_API_KEY` is missing, the registration endpoint returns a `rawVerificationToken` to allow manual verification.

---

## Running the Project Locally

```bash
# Clone the repo
git clone https://github.com/pratik-dhote-133/text-to-learn.git
cd text-to-learn

# Backend setup
cd server
npm install
# copy .env.example → .env and fill in the variables
npm run dev   # starts server on http://localhost:3000

# Frontend setup (in a new terminal)
cd ../client
npm install
# copy .env.example → .env and set VITE_API_BASE_URL
npm run dev   # starts Vite dev server on http://localhost:5173
```

Visit `http://localhost:5173` to interact with the app.

---

## Testing & Building

### Backend tests
```bash
cd server
npm test   # runs Jest/Supertest suite
```

### Frontend production build
```bash
cd ../client
npm run build   # creates ./dist (Vite) ready for Vercel
```

---

## API Documentation

All routes are prefixed with `/api`.

### Auth Routes (`/api/auth`)
| Method | Path | Description | Auth |
|--------|------|-------------|------|
| `POST` | `/register` | Register a new local account (email verification sent) | Public |
| `GET`  | `/verify-email/:token` | Verify email using token returned during dev fallback or from Resend email | Public |
| `POST` | `/resend-verification` | Request a new verification email (rate‑limited) | Public |
| `POST` | `/login` | Email/password login – only works after verification | Public |
| `POST` | `/google` | Google OAuth login – receives Google ID token | Public |
| `POST` | `/forgot-password` | Initiate password‑reset flow (email sent) | Public |
| `POST` | `/reset-password/:token` | Reset password using token | Public |
| `GET`  | `/me` | Get current authenticated user | **Protected** |

### Course Routes (`/api/courses`)
| Method | Path | Description | Auth |
|--------|------|-------------|------|
| `POST` | `/generate` | Generate a new course for a given `topic` (AI request) | **Protected** |
| `GET`  | `/` | List recent courses for the signed‑in user (paginated) | **Protected** |
| `GET`  | `/:id` | Get full course details (modules & lessons) | **Protected** |
| `POST` | `/generate-lesson/:courseId/:moduleIndex/:lessonIndex` | Generate a specific lesson on demand | **Protected** |
| `PUT`  | `/complete/:courseId/:moduleIndex/:lessonIndex` | Mark a lesson as completed (updates progress) | **Protected** |
| `GET`  | `/progress/:courseId` | Retrieve progress data for a course | **Protected** |

All protected routes require an `Authorization: Bearer <jwt>` header.

---

## Deployment

- **Frontend** – hosted on **Vercel**. The project is configured to deploy from the `feature/google-auth` branch (or `main` after merge). Environment variable `VITE_API_BASE_URL` should point to the backend URL.
- **Backend** – hosted on **Render**. The service builds the `server/` directory and runs `node server.js`. Set the same environment variables as in the local `.env` (except `PORT` which Render provides).

Current live deployments:
- Frontend: https://text-to-learn-five.vercel.app/
- Backend: https://text-to-learn-api-dm45.onrender.com/

When ready to release, push the updated `feature/google-auth` branch; the CI workflow will run tests, and Vercel/Render will automatically redeploy from the updated branch.

---

## Known Limitations

- **Resend testing‑domain restriction** – when using Resend’s free onboarding domain, verification emails can only be sent to the address specified in `EMAIL_FROM`. In development we expose a raw token when the provider fails.
- **Gemini token limit** – `maxOutputTokens: 1500` works for current curriculum size; extremely large topics may truncate.
- **Rate limiting** – per‑user generation is limited to 5 requests per hour (configurable in `rateLimiter.js`).
- **No refresh token flow** – JWTs are short‑lived; users must log in again after expiry.
### 7. JWT-Based Authentication, Google Sign-In, and Protected API Routes

The application implements secure authentication using a combination of traditional email/password login and Google Sign-In, with JSON Web Tokens (JWT) for authenticated API access.

Authentication includes:

- **Email/Password Authentication:** User passwords are securely hashed using `bcryptjs`.
- **Google Sign-In:** Integrates Google OAuth authentication to allow users to sign in with their Google accounts.
- **JWT Authentication:** Uses `jsonwebtoken` to generate and verify tokens for authenticated sessions.
- **Protected API Routes:** Uses Bearer tokens to authenticate requests to protected backend endpoints.
- **Frontend Authentication State:** Stores authentication information locally and attaches the JWT to protected API requests.

The backend verifies Google ID tokens before issuing application JWTs, enabling authenticated access to protected resources.

---

## Contributing

Contributions are welcome! Please fork the repository, create a feature branch, and submit a pull request. Ensure that:
- All new code is covered by tests.
- Linting passes (`npm run lint`).
- The CI workflow succeeds.

---

## License

MIT © 2024‑2026 Pratik Dhote
