# Project Overview

**Text-to-Learn** is a full-stack, AI-powered curriculum and interactive learning platform that converts a user-supplied topic string into a structured, multi-module course with on-demand lessons, code examples, callout cards, curated YouTube tutorials, multiple-choice quizzes, and per-user progress tracking.

* **What problem it solves:** Self-directed learners face fragmented tutorials, inconsistent pacing, and no built-in way to test comprehension or track progress across arbitrary subjects.
* **Who it is for:** Self-learners, students, and software engineering candidates (the lesson prompts and callout types explicitly emphasize interview tips, complexity analysis, and edge cases for technical topics, while supporting non-technical domains as well).
* **Primary value proposition:** On-demand, structured 5-module curricula (16 core lessons + 3 tiered assessments) generated in seconds, paired with lazy lesson generation so users only pay the latency and token cost for lessons they actually open.
* **Apparent current stage:** Functional MVP / portfolio project with end-to-end authentication, persistence, and documented live deployments (Vercel for the frontend and Render for the backend in `README.md`), though lacking production-grade observability, automated CI test execution, and horizontal-scaling primitives.

---

## 1. Executive Summary

Text-to-Learn turns a short text prompt into a persistent, navigable course rather than a single stateless chat response. When a learner enters a topic on the home screen, the React client calls an Express API that classifies the topic into one of several domain templates, asks Google Gemini (`gemini-2.5-flash`) to customize a 4-module by 4-lesson curriculum around that topic, appends a 3-tier Final Assessment module, and saves the skeleton to MongoDB.

To keep initial course creation fast and token-efficient, the system uses a **two-phase lazy generation architecture**. Phase 1 generates and persists only the course outline (module and lesson titles). Phase 2 generates rich lesson blocks (`heading`, `paragraph`, `callout`, `code`, `video`, and `mcq`) only when the learner opens a specific lesson, storing the result back into the MongoDB course document so subsequent visits are served directly from the database.

Key engineering choices include combining deterministic domain roadmaps (`server/services/domainRoadmaps.js`) with LLM customization and structural post-validation in `courseController.js`, queuing Gemini calls through `p-queue` (concurrency 2), guarding against duplicate clicks with an in-memory `generationMap` lock and HTTP 202 polling, and supporting both verified email/password accounts (with Resend transactional emails) and Google OAuth sign-in.


*/
"One important engineering decision was combining predefined domain roadmaps with AI customization. I use domainRoadmaps.js to provide a reliable learning structure and courseController.js to customize and validate the generated course structure.

I also use p-queue in aiService.js with concurrency set to two to control simultaneous Gemini requests.

To prevent duplicate lesson generation, I use an in-memory generationMap lock in courseController.js, along with HTTP 202 polling while generation is in progress.

Finally, I support both verified email/password authentication using Resend and Google OAuth sign-in through authController.js and emailService.js."
/*

The codebase has clear strengths in its structured JSON lesson schema, defensive AI fallbacks, and solid cryptographic token hygiene for email verification and password resets. Its main limitations are in-memory concurrency locks and rate limiting (which do not share state across multiple server instances), unverified/incomplete test coverage in CI, missing authorization scoping on the YouTube lookup endpoint, stale documentation relative to the actual routes and test runner, and several unused dependencies and scratch files left in the repository.

---

## 2. Problem Statement

### The Underlying Problem
Learners exploring a new subject—whether Rust concurrency, dynamic programming, or photography—typically bounce between search results, long-form documentation, and uncurated YouTube videos. General-purpose AI chat interfaces can explain individual concepts, but they produce linear walls of text without persistent curriculum structure, progress tracking, embedded video tutorials, or repeatable assessments.

### Why It Matters
Without structure and checkpoints, self-paced learners struggle to know what to learn next, how foundational concepts build toward advanced ones, and whether they have actually retained the material.

### How Users Solve It Without This Project
* Manually piecing together syllabi from MOOCs, blogs, and YouTube playlists.
* Prompting a general LLM repeatedly in a chat window and losing track of progress across sessions.
* Buying pre-recorded video courses that cannot adapt to niche or hybrid topics (such as "Java Data Structures").

### Friction Removed
* Eliminates manual syllabus planning by generating a predictable 4x4 curriculum plus Beginner, Intermediate, and Advanced assessments from a single topic input.
* Combines text explanations, syntax-highlighted code, interview/pitfall callouts, filtered YouTube tutorials, and graded MCQs inside one workspace.
* Persists completed lessons, visual roadmap state, and best quiz scores per user.

### Assumptions About Users
* Users can express what they want to learn in a 3–100 character ASCII topic string (`courseController.js`).
* Users have an internet connection and either a Google account or a verifiable email address.
* Users prefer concise, bite-sized explanations with 5-question knowledge checks rather than academic textbook prose.

---

## 3. Target Users and Use Cases

### Primary Users (Verified from Code and Prompts)
* **Technical Learners & Interview Candidates:** Strongly evidenced by `aiService.js` (special `tech` prompt requiring dry runs, Big-O time/space complexity, memoization/tabulation, and callout styles like `interview_tip`, `complexity_note`, `edge_case_warning`, `common_bug`) and `LessonRenderer.jsx` (Prism syntax highlighting).
* **General Self-Directed Learners:** Supported by `detectDomain()` and `domainRoadmaps.js`, which include non-technical templates (`cooking`, `fitness`, `dance`, `photography`, `general`) and explicitly suppress code blocks for non-tech domains.

### Secondary Users (Inferred)
* **Educators or Mentors:** Could generate baseline outlines and print lessons to PDF via `window.print()` (`LessonRenderer.jsx`) or export visual roadmaps as PNGs (`LearningRoadmap.jsx`) as study handouts.

### Admin or Operational Users
* **None implemented:** There is no admin role, moderation dashboard, or user-management interface in `User.js` or any route file.

### Main Use Cases (Verified)
1. Sign up with email/password (with email verification) or Google Sign-In.
2. Generate a structured course from a topic string and view an interactive visual roadmap.
3. Open individual lessons to trigger on-demand AI content generation and YouTube video matching.
4. Complete 5-question lesson knowledge checks or 10-question tiered final assessments and record best scores.
5. Track completion across lessons and modules, resume the next incomplete lesson from the home page, search past courses in the sidebar, export the roadmap as PNG, or print a lesson as PDF.

---

## 4. Core User Journey

The primary workflow spans authentication, course skeleton creation, lazy lesson generation, YouTube video enrichment, and progress/quiz persistence.

```mermaid
sequenceDiagram
    participant U as User (Browser)
    participant FE as React Client (Vite)
    participant API as Express API + Auth/RateLimit
    participant AI as aiService (Gemini 2.5 Flash)
    participant YT as youtubeService (YouTube v3)
    participant DB as MongoDB (Mongoose)

    U->>FE: Enter topic on Home & submit
    FE->>API: POST /api/courses/generate (Bearer JWT)
    API->>API: Validate JWT, rate limit (10/hr), generationMap lock
    API->>AI: generateCourseStructure(topic)
    AI->>AI: detectDomain() + load baseline roadmap
    AI-->>API: 4x4 JSON structure (or fallback)
    API->>API: Normalize 4x4 + append Module 5 Final Assessment
    API->>DB: Course.create(...)
    DB-->>API: Saved Course (_id)
    API-->>FE: 201 Created (Course JSON)
    FE->>U: Navigate to /course/:id (LearningRoadmap)

    U->>FE: Click Lesson in Module/Roadmap
    FE->>API: GET /api/courses/:id
    API-->>FE: Course JSON (lesson.isGenerated = false)
    FE->>API: POST /api/courses/generate-lesson/:id/:m/:l
    API->>AI: generateLesson(courseTitle, modTitle, lessonTitle)
    AI-->>API: Structured content blocks + 5 or 10 MCQs
    API->>DB: Course.findOneAndUpdate($set lesson fields, isGenerated=true)
    API-->>FE: Updated Course JSON

    FE->>API: GET /api/youtube?query=...&courseId=...
    API->>DB: Course.findById(courseId) for usedVideoIds
    API->>YT: searchYouTubeVideo(title, query, usedVideoIds)
    YT-->>API: Scored videoId (or fallback)
    API->>DB: Push videoId to course.usedVideoIds
    API-->>FE: { videoId, title, thumbnail }
    FE->>U: Render Lesson, embedded YouTube iframe, & Quiz

    U->>FE: Submit Quiz & Mark Complete
    FE->>API: POST /api/courses/:id/quiz & POST /api/courses/:id/progress
    API->>DB: Update quizScores Map & completedLessons[]
    API-->>FE: Updated scores & completion state
```

### Step-by-Step Breakdown
1. **Course Skeleton Generation:** User submits a topic in `Home.jsx`. `courseController.generateCourse` enforces auth (`protect`), rate limiting (`generateLimiter`), an in-memory per-user-topic lock (`generationMap`), and strict ASCII topic validation (3–100 chars). `aiService.generateCourseStructure` detects the domain, passes the corresponding `domainRoadmaps.js` template to Gemini, and returns a 4x4 outline (falling back to the raw template on error). The controller normalizes it to 4x4, appends Module 5 (3 assessments), and writes to MongoDB.
   * *Failure modes:* Missing/invalid JWT (401), unverified email (403), invalid topic (400), rate limit exceeded (429), duplicate concurrent click (202), Gemini failure (silently degrades to domain template), or MongoDB failure (400/500).
2. **Roadmap Exploration:** `CoursePage.jsx` fetches `GET /api/courses/:id` and renders `LearningRoadmap.jsx`, showing per-module and overall completion percentages, expandable lesson lists, and one-click PNG export via `html-to-image`.
3. **On-Demand Lesson Generation:** `LessonPage.jsx` loads the course and checks `lesson.isGenerated`. If `false`, it sends `POST /api/courses/generate-lesson/:id/:moduleIndex/:lessonIndex`. If the server returns `202` (already generating), `LessonPage.jsx` polls every 3 seconds. `aiService.generateLesson` picks either the 10-MCQ assessment prompt or the tech/non-tech teaching prompt, retries once on invalid JSON/missing blocks, and falls back to `minimalValidLesson` if needed.
   * *Failure modes:* Rate limit exceeded (429), AI error (502 when error message matches `/AI|API|timeout|rate limit/i`, though `generateLesson` catches internal errors and returns `minimalValidLesson`), or polling never terminating if the server crashes mid-request until `GENERATION_TTL` (60s) expires.
4. **Video Enrichment:** `VideoBlock` inside `LessonRenderer.jsx` calls `GET /api/youtube?query=...&courseId=...`. `youtubeService` runs up to 4 search queries plus an ultimate fallback against YouTube Data API v3, scores results, avoids `course.usedVideoIds`, saves the chosen ID, and falls back to hardcoded video ID `PkZNo7MFNFg` if needed.
5. **Quiz & Completion:** Answering all MCQs enables submission to `POST /api/courses/:id/quiz`, updating `attempts` and max `score` in MongoDB. Clicking complete triggers `POST /api/courses/:id/progress` to toggle `"moduleIndex_lessonIndex"` in `completedLessons`.

---

## 5. Feature Breakdown

### Fully Implemented Features
* **Local Email/Password Auth with Verification & Reset (`authController.js`, `emailService.js`, `Login.jsx`, `Signup.jsx`, `VerifyEmail.jsx`, `ForgotPassword.jsx`, `ResetPassword.jsx`):** Registration with bcrypt hashing, 256-bit SHA-256-hashed verification tokens (24h TTL, single-use), 60-second resend cooldown, non-enumerating forgot-password flow with 1h reset tokens, and idempotent welcome emails.
* **Google OAuth Sign-In (`authController.googleAuth`, `@react-oauth/google`):** Server-side ID token verification via `google-auth-library`. Blocks silent merging into existing `local` accounts with HTTP 409 `existing_local_account`.
* **Domain-Aware Course Structure Generation (`aiService.js`, `domainRoadmaps.js`, `courseController.js`):** Keyword domain classifier across 15 domain labels mapped to 8 baseline templates, customized by Gemini 2.5 Flash and normalized to 4x4 + 3 assessments.
* **Lazy Lesson & Tiered Assessment Generation (`aiService.generateLesson`, `LessonPage.jsx`, `LessonRenderer.jsx`):** Differentiated prompts for standard tech lessons, standard non-tech lessons, and Beginner/Intermediate/Advanced assessments; renders headings, paragraphs, 9 styled callout types, syntax-highlighted code, YouTube embeds, and interactive MCQs.
* **Curated YouTube Search Proxy (`youtubeService.js`, `courseController.getYoutubeVideo`):** Multi-query fallback, trusted channel boosting, shorts/music/reaction filtering, and per-course deduplication via `usedVideoIds`.
* **Interactive Learning Roadmap & PNG Export (`LearningRoadmap.jsx`):** Accordion module view, next-lesson highlight, optimistic completion toggle, and high-DPI PNG download via `html-to-image`.
* **Lesson Print-to-PDF (`LessonRenderer.jsx`, `index.css`):** CSS `@media print` stylesheet hiding navigation chrome and forcing page breaks before MCQs, triggered via `window.print()`.
* **Course History, Search & Pagination (`Sidebar.jsx`, `RecentCourses.jsx`, `courseController.getCourses`):** Paginated backend listing with `q` regex search and client-side sidebar title filtering.

### Partially Implemented Features
* **Course Source Tracking (`Course.js`):** `Course` schema defines `source: { type: String, enum: ['ai', 'repaired', 'fallback'], default: 'ai' }`, but `courseController.generateCourse` never sets `source` when AI falls back or structure is auto-repaired.
* **Per-Lesson Video Caching (`Course.js`, `LessonRenderer.jsx`):** `lessonSchema` defines `videoId: { type: String }`, yet `getYoutubeVideo` does not receive `moduleIndex`/`lessonIndex` or persist `videoId` on the lesson subdocument; `VideoBlock` re-queries `/api/youtube` on every lesson mount.
* **Unused Client PDF Libraries (`client/package.json`):** `html2pdf.js`, `jspdf`, and `html2canvas` are installed and `.html2pdf__page-break` remains in JSX/CSS, but actual PDF export was replaced with `window.print()`.
* **Per-User Search Pagination (`Sidebar.jsx`):** `Sidebar.jsx` calls `GET /api/courses` without `limit`, relying on the default `limit=20` while `RecentCourses.jsx` requests `limit=5`; users with >20 courses have no UI pagination controls to access older courses.

### Experimental / Legacy / Unused Code
* **Stub Course Service (`server/services/courseService.js`):** Simple synchronous stub returning hardcoded modules; not imported anywhere.
* **Unused OpenAI Dependency (`server/package.json`):** `openai` (`^6.34.0`) is listed in dependencies but not imported in any application source file.
* **Debug Route (`server/routes/debugRoutes.js`):** Mounted at `/api/debug` exposing `POST /api/debug/reset-password` directly to `resetPassword` (which rejects missing `:token` with 400, making it non-functional dead code).
* **Login Notification Email (`emailService.sendLoginNotificationEmail`):** Implemented in `emailService.js` and explicitly noted as disabled in `authController.js`.
* **Manual Verification & Scratch Scripts (`server/verify.js`, `server/testAI.js`, `server/scratch/*`):** Ad-hoc scripts for manual AI/QA probing; `testAI.js` references `@google/genai` (not in `server/package.json`).

---

## 6. Technology Stack

| Layer | Technology | Where It Is Used | Why It Fits | Trade-Offs |
| ----- | ---------- | ---------------- | ----------- | ---------- |
| Frontend | React 19, Vite 8, React Router DOM 7 | `client/src/` | Fast SPA development, simple client routing, broad ecosystem | Client-rendered only (no SSR/SEO for public course sharing); React 19 + ESLint flat rules currently report hook lint errors |
| Styling & Export | Vanilla CSS (`@media print`), `html-to-image`, `react-syntax-highlighter` | `client/src/index.css`, `LearningRoadmap.jsx`, `LessonRenderer.jsx` | Zero CSS framework overhead, clean print-to-PDF and PNG roadmap export, Prism code blocks | Print-to-PDF depends on browser print dialog; unused `html2pdf.js`/`jspdf`/`html2canvas` bloat `node_modules` |
| Backend API | Node.js, Express 5 | `server/server.js`, `routes/`, `controllers/` | Lightweight JSON REST API matching JS frontend stack | Single-process monolith; `express` v5 is newer with minor ecosystem differences |
| Database | MongoDB + Mongoose 9 | `server/config/db.js`, `server/models/` | Flexible nested documents (`modules` -> `lessons` -> `content: Mixed`) match variable lesson block arrays cleanly | Entire course including all generated lessons sits in one document (16 MB BSON cap, large payloads on fetch) |
| AI Layer | `@google/generative-ai` (`gemini-2.5-flash`), `p-queue` | `server/services/aiService.js` | Low-latency structured JSON generation; `p-queue` caps concurrent Gemini calls at 2 per process | `maxOutputTokens: 1500` is passed as the 2nd argument of `generateContent` (which is `requestOptions` in this SDK), so it is most likely not applied; JSON mode/`responseSchema` is not used; `p-queue` is process-local only |
| Video Integration | YouTube Data API v3 via `axios` | `server/services/youtubeService.js` | Avoids maintaining a video library; multi-query scoring improves relevance | Consumes YouTube quota (up to 5 search calls per lesson view without per-lesson caching) |
| Authentication | `jsonwebtoken`, `bcryptjs`, `google-auth-library`, `@react-oauth/google`, Node `crypto` | `authController.js`, `authMiddleware.js`, `AuthContext.jsx` | Stateless JWT auth + verified Google OAuth + SHA-256 hashed single-use email/reset tokens | JWT stored in `localStorage` (XSS exposure); 30-day expiry without refresh/revocation |
| Email | Resend SDK | `server/services/emailService.js` | Simple HTTP API for transactional verification, welcome, and reset emails | Free onboarding domain restricts recipients unless a custom domain is verified |
| Rate Limiting | `express-rate-limit` | `server/middleware/rateLimiter.js` | Caps AI generation at 10 req/hour per authenticated `req.user._id` | In-memory store resets on restart and does not coordinate across replicas |
| Testing & CI | Node `assert` scripts, GitHub Actions | `server/tests/`, `.github/workflows/ci.yml` | Zero external test framework setup for unit checks; CI verifies client build & server syntax | `README.md` claims Jest/Supertest, which are absent; CI does not run `npm test` or `npm run lint` |

---

## 7. High-Level Architecture

Text-to-Learn is a two-tier client-server monolith: a React SPA served statically (e.g., Vercel) communicating over CORS-enabled HTTP+JSON with a single Express backend (e.g., Render) backed by MongoDB Atlas and three external SaaS APIs (Gemini, YouTube Data v3, Resend).

```mermaid
flowchart LR
    User([Learner Browser]) --> SPA["React + Vite SPA\n(AuthContext, LearningRoadmap, LessonRenderer)"]
    SPA -->|HTTPS + Bearer JWT| Express["Express 5 API Server\n(CORS, protect, generateLimiter)"]
    
    subgraph Backend["server/ Monolith"]
        Express --> AuthCtrl["authController\n(JWT, bcrypt, SHA-256 tokens)"]
        Express --> CourseCtrl["courseController\n(generationMap lock, 4x4 validator)"]
        CourseCtrl --> AISvc["aiService\n(p-queue concurrency=2, domainRoadmaps)"]
        CourseCtrl --> YTSvc["youtubeService\n(multi-query scorer)"]
        AuthCtrl --> EmailSvc["emailService\n(HTML templates)"]
    end

    AuthCtrl --> Mongo[(MongoDB / Mongoose\nUsers & Courses)]
    CourseCtrl --> Mongo
    AuthCtrl --> GoogleOAuth["Google OAuth2 / ID Token Verify"]
    EmailSvc --> Resend["Resend API"]
    AISvc --> Gemini["Google Gemini 2.5 Flash"]
    YTSvc --> YouTube["YouTube Data API v3"]
```

### Component Responsibilities
* **Frontend (`client/src/`):** Manages routing (`App.jsx`), JWT session persistence in `localStorage` (`AuthContext.jsx`), topic submission (`Home.jsx`), visual roadmap and PNG export (`LearningRoadmap.jsx`), polling during concurrent lesson generation (`LessonPage.jsx`), and rich block rendering + quiz grading (`LessonRenderer.jsx`).
* **Middleware & Routing (`server/routes/`, `server/middleware/`):** `protect` verifies the JWT, loads the `User` from MongoDB on every protected request, and enforces `isEmailVerified` for `local` accounts. `generateLimiter` throttles AI endpoints to 10 successful requests per hour per user.
* **Controllers (`server/controllers/`):** Orchestrate validation, in-memory `generationMap` locking, DB reads/writes, and safe error responses.
* **Services (`server/services/`):** Encapsulate Gemini prompting/parsing/fallbacks (`aiService.js`, `domainRoadmaps.js`), YouTube search/scoring (`youtubeService.js`), and Resend email delivery (`emailService.js`).
* **Background Processing:** None. All AI, YouTube, and email operations execute asynchronously inside the HTTP request-response lifecycle, bounded only by `p-queue` (concurrency 2) for Gemini and axios 5s timeouts for YouTube.

---

## 8. Module and Folder Map

| Path | Responsibility | Important Notes |
| ---- | -------------- | --------------- |
| `server/server.js` | Express app setup, startup env checks, DB connect, route mounting, global error handlers | Mounts `/api/auth`, `/api/courses`, `/api/debug`, and `/api/youtube`; logs fatal exceptions without exiting |
| `server/config/db.js` | MongoDB connection via `MONGODB_URI` | Calls `process.exit(1)` if initial connection fails |
| `server/models/User.js` | User schema (local & Google OAuth, email verification, reset tokens) | Has compound/sparse `googleId` index and `unique` `email` |
| `server/models/Course.js` | Course, Module, Lesson schemas, `completedLessons`, `quizScores` Map | Indexed on `{ userId: 1, createdAt: -1 }`; `content` is `Mixed` array |
| `server/middleware/authMiddleware.js` | `protect` middleware (JWT verify + DB user lookup + email verification check) | Throws at module load if `JWT_SECRET` is missing |
| `server/middleware/rateLimiter.js` | `generateLimiter` (10 req/hr per user ID, `skipFailedRequests: true`) | Applied only to `/generate` and `/generate-lesson` |
| `server/controllers/authController.js` | Register, verify email, resend, login, Google OAuth, forgot/reset password, `/me` | Uses `crypto.randomBytes(32)` + SHA-256 hashes; 30d JWT |
| `server/controllers/courseController.js` | Course/lesson generation, `generationMap` lock, YouTube proxy, progress & quizzes | Top-level `setInterval` (60s) cleans locks; `getYoutubeVideo` lacks `userId` check |
| `server/services/aiService.js` | Domain detection, Gemini 2.5 Flash prompts, `p-queue`, JSON cleanup & fallbacks | Passes `{ generationConfig: { maxOutputTokens: 1500 } }` in the wrong argument position (likely ignored); retries lesson generation once before `minimalValidLesson` |
| `server/services/domainRoadmaps.js` | 8 baseline 4x4 curriculum templates (`tech`, `dsa`, `machine_learning`, etc.) | Used both to seed prompts and as fallback outlines |
| `server/services/youtubeService.js` | Multi-query YouTube Data API v3 search, filtering, and heuristic scoring | Hardcoded fallback video ID `PkZNo7MFNFg` |
| `server/services/emailService.js` | Resend client wrapper and dark-themed HTML email templates | Returns `{ ok: false }` gracefully when `RESEND_API_KEY` is absent |
| `server/routes/` | `authRoutes.js`, `courseRoutes.js`, `debugRoutes.js` | `debugRoutes.js` is legacy/unusable reset stub |
| `server/tests/` | `auth.test.js` (62 source/unit checks) and `courseController.test.js` | Node `assert` scripts; `courseController.test.js` hangs on exit due to `setInterval` |
| `client/src/context/AuthContext.jsx` | Reads/writes `userInfo` in `localStorage`, exposes `login`/`logout` | No proactive JWT expiry validation |
| `client/src/utils/api.js` | `API_BASE_URL` (`VITE_API_URL`) and `apiFetch` helper | Note: pages mostly use raw `fetch` with `API_BASE_URL` |
| `client/src/pages/` | `Home`, `CoursePage`, `ModulePage`, `LessonPage`, `Login`, `Signup`, `VerifyEmail`, `ForgotPassword`, `ResetPassword` | `LessonPage` handles 202 polling for concurrent lesson generation |
| `client/src/components/` | `Layout`, `Sidebar`, `RecentCourses`, `LearningRoadmap`, `LessonRenderer` | `LearningRoadmap` exports PNG; `LessonRenderer` handles quizzes & print PDF |
| `.github/workflows/ci.yml` | GitHub Actions workflow on `main`/`master` | Runs `client` Vite build and `node -c` syntax checks on 4 server files |

*Where a new engineer should start reading:* `server/server.js` -> `server/routes/courseRoutes.js` -> `server/controllers/courseController.js` -> `server/services/aiService.js`, then `client/src/App.jsx` -> `client/src/pages/Home.jsx` -> `client/src/pages/LessonPage.jsx`.

---

## 9. Data Model

The data model consists of two top-level Mongoose collections: `User` and `Course`.

```mermaid
erDiagram
    USER ||--o{ COURSE : owns
    USER {
        ObjectId _id PK
        string name
        string email UK
        string password "nullable for Google"
        string googleId "sparse index"
        string authProvider "local | google"
        boolean isEmailVerified
        string emailVerifyToken "SHA-256 hash"
        date emailVerifyExpires
        date verifyResendAfter
        boolean welcomeEmailSent
        date firstLoginEmailSentAt
        string passwordResetToken "SHA-256 hash"
        date passwordResetExpires
    }
    COURSE {
        ObjectId _id PK
        ObjectId userId FK
        string title
        string description
        string topic
        string source "ai | repaired | fallback"
        stringArray usedVideoIds
        stringArray completedLessons "moduleIdx_lessonIdx"
        map quizScores "key -> {score, attempts, totalQuestions}"
        ModuleArray modules "embedded 5 modules"
    }
    MODULE {
        string title
        LessonArray lessons "embedded 4 or 3 lessons"
    }
    LESSON {
        string title
        stringArray objectives
        mixedArray content "heading, paragraph, callout, code, video, mcq"
        boolean isGenerated
        string videoId "unused currently"
    }
```

### Key Modeling Details
* **Ownership & Indexing:** Every `Course` belongs to a single `User` via `userId`. A compound index `{ userId: 1, createdAt: -1 }` optimizes the user's course list and recent sorting.
* **Embedded Curriculum Hierarchy:** Modules and lessons are embedded directly inside `Course` rather than stored in separate collections. Fetching `GET /api/courses/:id` returns the entire course tree and all generated lesson content in one read.
* **Polymorphic Lesson Content:** `lessonSchema.content` is `[mongoose.Schema.Types.Mixed]`, allowing heterogeneous block objects (`heading`, `paragraph`, `callout`, `code`, `video`, `mcq`). `LessonRenderer.jsx` also includes legacy fallback mapping if `lesson.content` is an object rather than an array.
* **State Transitions:**
  * `User`: Local signup (`isEmailVerified: false`) -> `verifyEmail` (`isEmailVerified: true`, `emailVerifyToken: null`, `welcomeEmailSent: true`). Password reset sets `passwordResetToken`/`Expires` -> `resetPassword` clears them on first use.
  * `Lesson`: Created with `isGenerated: false` and empty `content` -> `generateLessonContent` atomically sets `objectives`, `content`, and `isGenerated: true`.
  * `Progress & Quizzes`: `completedLessons` stores `"mIdx_lIdx"` strings (toggled in place). `quizScores` is a Mongoose `Map` keyed by `"mIdx_lIdx"`, preserving the user's highest `score` while incrementing `attempts`.
* **Deletion / Archival:** No delete or archive endpoints exist for courses or user accounts; data grows append-only.

---

## 10. API and Interface Design

All API routes are mounted on Express (`server/server.js`) without a version prefix (e.g., `/api/auth`, `/api/courses`, `/api/youtube`).

### Endpoints Summary
* **Auth (`/api/auth`):**
  * `POST /register` (public): Creates unverified local user, emails verification link (returns `rawVerificationToken` in non-production if email fails).
  * `GET /verify-email/:token` (public): Consumes token, marks verified, sends welcome email once, returns user profile + 30d JWT.
  * `POST /resend-verification` (public): Enforces 60s per-user cooldown (`429`); returns uniform `200` message otherwise to prevent enumeration.
  * `POST /login` (public): Returns `401` on bad credentials, `400` for Google-only accounts, `403` (`requiresVerification: true`) if unverified, `200` + JWT otherwise.
  * `POST /google` (public): Verifies Google ID token, creates/links Google user, rejects `local` email collisions with `409`.
  * `POST /forgot-password` (public): Sets 1h SHA-256 reset token and sends email; returns `isGoogleAccount: true` for Google users.
  * `POST /reset-password/:token` (public): Validates token + password (`>= 6` chars), updates bcrypt hash, clears token.
  * `GET /me` (protected): Returns `req.user` (without `password`).
* **Courses (`/api/courses`, all protected via `protect`):**
  * `GET /`: Paginated list (`page`, `limit` capped at 100, `sort` default `-createdAt`, `q` regex filter) returning `{ total, page, limit, courses }`.
  * `GET /:id`: Returns full course document scoped by `{ _id, userId }`.
  * `POST /generate` (+ `generateLimiter`): Validates `topic`, acquires `generationMap` lock, generates 4x4 + 3 assessments, returns `201` (or `202` if locked).
  * `POST /generate-lesson/:id/:moduleIndex/:lessonIndex` (+ `generateLimiter`): Generates lesson if `!isGenerated`, returns updated course (or `202` if locked).
  * `POST /:id/progress`: Toggles `"moduleIndex_lessonIndex"` in `completedLessons`.
  * `POST /:id/quiz`: Records `{ moduleIndex, lessonIndex, score, totalQuestions }` keeping max score.
  * `GET /youtube` and `GET /api/youtube` (protected): Searches YouTube and updates `course.usedVideoIds`.
* **Debug (`server/routes/debugRoutes.js`):** `POST /api/debug/reset-password` (unprotected route pointing to `resetPassword`, fails with `400` because `req.params.token` is undefined).

### Input Validation & Error Conventions
* Validation is manual inside controllers (`if (!topic ...) return res.status(400)...`).
* Error response shapes are slightly inconsistent across controllers: `authController` returns `{ message }`, whereas `courseController` mixes `{ error }` on validation/404s and `{ success: false, error }` via `sendSafeError`.
* **Idempotency:** `generateLessonContent` is naturally idempotent once `isGenerated` is `true` (returns existing course immediately) and deduplicates concurrent in-flight clicks via `generationMap` (`202`). `markLessonComplete` is a toggle (non-idempotent).
* **Documentation Discrepancy:** `README.md` documents `PUT /complete/:courseId/:moduleIndex/:lessonIndex` and `GET /progress/:courseId`, neither of which exists in `courseRoutes.js`.

---

## 11. Authentication and Authorization

* **Identity Establishment:**
  * *Local:* Email (lowercased, trimmed) + bcrypt password (`genSalt(10)`). Requires clicking a single-use email verification link containing a 256-bit random hex token (`crypto.randomBytes(32)`), whose SHA-256 hash is stored in MongoDB.
  * *Google OAuth:* Client obtains a Google ID token via `@react-oauth/google`; `authController.googleAuth` verifies the token signature, expiry, `GOOGLE_CLIENT_ID` audience, and `email_verified` claim using `google-auth-library`.
* **Session / Token Management:** Stateless HMAC-SHA256 JWTs signed with `JWT_SECRET` (`{ id }`, `expiresIn: '30d'`). The React client stores the full user+token JSON object in `localStorage` under `userInfo` and attaches `Authorization: Bearer <token>` on API calls.
* **Authorization Checks:**
  * `authMiddleware.protect` verifies the JWT, queries `User.findById(decoded.id).select('-password')`, and blocks unverified `local` accounts with `403`.
  * Course routes (`getCourseDetails`, `generateLessonContent`, `markLessonComplete`, `submitQuizScore`, `getCourses`) scope queries with `userId: req.user._id`.
* **Security Limitations & Missing Safeguards:**
  * `getYoutubeVideo` queries `Course.findById(courseId)` **without** `userId: req.user._id` (IDOR gap allowing any logged-in user to read/append to another course's `usedVideoIds`).
  * `localStorage` token storage is vulnerable to XSS if any script injection occurs, and 30-day JWTs cannot be revoked upon password reset or logout.
  * `login`, `register`, and `forgot-password` lack brute-force rate limiting.
  * `forgotPassword` returns `isGoogleAccount: true` in the response body when queried with a Google user's email, enabling partial account-type enumeration.

---

## 12. Important Engineering Decisions

### 1. Two-Phase Lazy Generation (Skeleton First, Lessons On Demand)
* **Decision:** Generate only module/lesson titles during `POST /generate`, deferring full lesson content and MCQs until the user opens each lesson (`POST /generate-lesson`).
* **Evidence:** `courseController.js` (`generateCourse` vs `generateLessonContent`), `Course.js` (`lessonSchema.isGenerated`), `LessonPage.jsx`.
* **Likely Reason:** Generating 19 full lessons upfront would take tens of seconds, risk large/slow responses and truncation, burn API quota for lessons a user never reads, and risk HTTP timeouts on Render.
* **Benefit:** Course creation completes in a single fast AI call; users only trigger Gemini/YouTube costs for lessons they open.
* **Cost:** Navigating to an unopened lesson incurs an AI loading delay (several seconds) and requires polling/concurrency-lock handling.
* **Alternative:** Background job queue (e.g., BullMQ + Redis) pre-generating lessons asynchronously after course creation.
* **When to Reconsider:** When users expect instant offline/PDF export of an entire course immediately after creation, or if async workers are introduced.

### 2. Hybrid Deterministic Domain Roadmaps + LLM Customization
* **Decision:** Classify the topic with keyword scoring (`detectDomain`), inject a curated 4x4 baseline roadmap from `domainRoadmaps.js` into the Gemini prompt, and normalize/pad the AI output to exactly 4x4 + 3 assessment lessons.
* **Evidence:** `server/services/aiService.js` (lines 48–157), `server/services/domainRoadmaps.js`, `server/controllers/courseController.js` (lines 75–137).
* **Likely Reason:** Pure zero-shot LLM syllabus generation can produce inconsistent module counts, vague titles, or invalid JSON.
* **Benefit:** Guarantees predictable UI layout (`LearningRoadmap.jsx` 4-module flow + 3 assessments) and provides an instant safe fallback when Gemini fails.
* **Cost:** Rigid 4x4 + 3 structure may feel artificial for very small or very broad topics; keyword `detectDomain` is brittle (e.g., `"rust"` is not in `tech` keywords, so `"Rust concurrency"` falls back to `general`).
* **Alternative:** Let the LLM determine dynamic module/lesson counts using Gemini structured outputs (`responseSchema`) without fixed 4x4 padding.
* **When to Reconsider:** When supporting adaptive course lengths (e.g., crash courses vs deep tracks) or improving domain classification beyond substring matching.

### 3. Embedded MongoDB Document Model for Courses
* **Decision:** Store the entire course—modules, lessons, polymorphic `content` blocks, `usedVideoIds`, `completedLessons`, and `quizScores`—inside a single `Course` document.
* **Evidence:** `server/models/Course.js`, `courseController.js` (`Course.findOneAndUpdate` with positional dot paths like `modules.${modIdx}.lessons.${lesIdx}`).
* **Likely Reason:** Eliminates joins when loading a course roadmap or lesson and fits variable JSON block arrays (`heading`, `code`, `mcq`, etc.) without migrations.
* **Benefit:** Single-query course retrieval (`GET /api/courses/:id`) and simple Mongoose schema evolution.
* **Cost:** `GET /api/courses` (sidebar and home list) fetches full `modules` including all generated lesson content, bloating list payloads as users generate more lessons; concurrency updates to `completedLessons` and `quizScores` use read-modify-save (`course.save()`), risking lost updates if two requests overlap.
* **Alternative:** Normalize `Lesson` and `UserProgress` into separate collections referenced by `courseId` and `userId`, or project out `modules.lessons.content` in list queries.
* **When to Reconsider:** Immediately add `.select('-modules.lessons.content')` to `getCourses`, and split collections if courses exceed ~50 lessons, support shared/public courses, or add multi-user enrollment.

### 4. In-Memory Concurrency Lock (`generationMap`) and `p-queue`
* **Decision:** Prevent duplicate course/lesson generation requests using a process-local `Map` with 60s TTL (returning HTTP `202` for duplicates) and throttle outbound Gemini calls using `p-queue` (`concurrency: 2`).
* **Evidence:** `courseController.js` (lines 6–16, 33–42, 191–199), `aiService.js` (line 5), `LessonPage.jsx` (lines 85–88).
* **Likely Reason:** Avoids adding Redis/BullMQ infrastructure while protecting against React StrictMode double-renders, impatient double-clicks, and Gemini burst rate limits.
* **Benefit:** Zero external infrastructure dependencies and smooth UX via 3-second client polling on `202`.
* **Cost:** Fails across multiple backend instances (no shared lock or global rate limit), loses lock state on restart, and `setInterval` in `courseController.js` lacks `.unref()`, preventing test processes from exiting cleanly.
* **Alternative:** Redis-backed distributed locks (`SET NX EX`) and a persistent job queue.
* **When to Reconsider:** Before scaling beyond a single Node process.

### 5. Heuristic Multi-Query YouTube Scoring with Per-Course Deduplication
* **Decision:** Query YouTube Data API v3 on demand with up to 4 query variants, filter out non-educational keywords (`shorts`, `music`, `reaction`), boost trusted channels (+15), exclude `course.usedVideoIds`, and fall back to a hardcoded video ID (`PkZNo7MFNFg`).
* **Evidence:** `server/services/youtubeService.js`, `courseController.js` (`getYoutubeVideo`).
* **Likely Reason:** AI-hallucinated YouTube URLs break frequently; querying YouTube live ensures valid playable embeds while avoiding repeating the same introductory video across lessons in a course.
* **Benefit:** Resilient to missing/bad search results and improves educational relevance without storing video assets.
* **Cost:** Up to 5 YouTube Data API `search.list` calls (100 quota units each!) can fire per lesson view because `lesson.videoId` is not persisted back to the lesson subdocument; the final hardcoded fallback (`PkZNo7MFNFg`, a JS tutorial) is unrelated to non-JS topics like cooking or dance.
* **Alternative:** Persist `videoId` on `lessonSchema` once fetched, or fetch video lazily on user click / during lesson generation.
* **When to Reconsider:** Immediately when YouTube API daily quota (default 10,000 units/day) becomes a bottleneck.

### 6. SHA-256 Token Hashing + Explicit Google/Local Account Separation
* **Decision:** Store only SHA-256 hashes of 256-bit random email-verification and password-reset tokens, and reject Google OAuth login (`409`) when an unlinked `local` account already exists for that email.
* **Evidence:** `server/controllers/authController.js` (lines 54–63, 322–329).
* **Likely Reason:** Prevents database read leaks from compromising reset/verification links, enables O(1) indexed hash lookup, and prevents pre-hijacking where an attacker registers a local unverified account or vice versa.
* **Benefit:** Strong token hygiene and clear account ownership boundaries.
* **Cost:** Users who signed up with email/password cannot click "Continue with Google" without a separate account-linking flow.
* **Alternative:** Offer explicit authenticated account linking in user settings.
* **When to Reconsider:** When user feedback shows frequent friction from `409 existing_local_account` errors.

### 7. Stateless 30-Day JWT in `localStorage` vs Cookie Sessions
* **Decision:** Issue 30-day JWTs signed with `JWT_SECRET` and persist them in browser `localStorage`.
* **Evidence:** `authController.js` (`generateToken`), `AuthContext.jsx`.
* **Likely Reason:** Simple cross-origin integration between Vercel frontend and Render backend without configuring cross-site `SameSite=None` cookies or CSRF tokens.
* **Benefit:** Easy SPA + REST deployment across separate origins.
* **Cost:** Susceptible to XSS token theft and impossible to invalidate early (even after password reset).
* **Alternative:** Short-lived access tokens + `HttpOnly` refresh cookies or server-backed sessions, plus a `tokenVersion` check on `User`.
* **When to Reconsider:** Before handling sensitive user data, payments, or enterprise deployments.

---

## 13. Reliability and Failure Handling

* **AI Failures & Malformed JSON:** `generateCourseStructure` catches Gemini/JSON errors and returns the static `domainRoadmaps.js` template. `generateLesson` validates >=5 MCQs (and >=3 headings for standard lessons), retries once on failure, and falls back to `minimalValidLesson`.
  * *Risk:* `generateLessonContent` in `courseController.js` checks `/AI|API|timeout|rate limit/i` to return `502`, yet `aiService.generateLesson` catches errors internally and returns `minimalValidLesson`, so users silently receive generic placeholder content (mentioning algorithms/memoization even for non-tech courses!) instead of seeing a retryable error.
* **YouTube API Failures:** Each `axios.get` has a `5000ms` timeout and is wrapped in `try/catch`. Total failure returns hardcoded video ID `PkZNo7MFNFg` so `LessonRenderer` never crashes.
* **Email Provider Failures:** `emailService.sendEmail` returns `{ ok: false, reason }` rather than throwing. Registration still succeeds (`201`) and logs a warning; in non-production, `rawVerificationToken` is returned in the JSON payload.
* **Database & Process Crashes:** `connectDB()` exits (`process.exit(1)`) on initial startup failure. However, `server.js` catches `uncaughtException` and `unhandledRejection` by logging only without exiting or draining requests, which can leave the Node process in an undefined state.
* **Concurrency & Consistency Risks:**
  * `markLessonComplete` and `submitQuizScore` perform read-modify-save (`findOne` -> mutate array/Map -> `save()`), which can drop concurrent updates on the same course; atomic MongoDB operators (`$addToSet`/`$pull` or `$max`/`$inc`) would be safer.
  * `LessonPage.jsx` sets `inFlightRef.current = true` in `fetchCourse`, awaits `generateLesson()`—which on `202` sets a `setTimeout` and returns immediately—causing `finally` to reset `inFlightRef.current = false` while polling continues. Also, `useEffect` in `LessonPage.jsx` does not guard against switching lessons mid-poll cleanly if `generateLesson` resolves late.

---

## 14. Performance and Scalability

* **Expensive Workflows:**
  * `POST /api/courses/generate` and `POST /api/courses/generate-lesson` block HTTP connections waiting on Gemini 2.5 Flash (multiple seconds).
  * `GET /api/youtube` can sequentially invoke up to 5 YouTube Data API search calls (`5 * 5s = 25s` worst-case timeout).
* **Database Query & Payload Risks:**
  * `GET /api/courses` (`getCourses`) returns full `Course` documents—including all generated lesson `content` arrays—even though `Sidebar.jsx` only uses `_id` and `title`, and `RecentCourses.jsx` only needs `title`, `description`, `completedLessons`, and lesson counts. As a user generates lessons across 10–20 courses, `/api/courses` payloads will balloon dramatically.
  * `getCourses` uses unanchored case-insensitive regex (`new RegExp(q, 'i')`), which cannot use B-tree indexes efficiently and causes collection scans per user.
  * `authMiddleware.protect` executes `User.findById(decoded.id)` on *every* authenticated request (including every `GET /api/youtube` call).
* **Concurrency & Horizontal Scaling Constraints:**
  * `generationMap` (in-memory `Map`) and `express-rate-limit` (default `MemoryStore`) only work on a single Node process.
  * `p-queue` (`concurrency: 2`) serializes Gemini traffic per process, which limits throughput under multi-user load even if Gemini quota allows higher concurrency.
* **Caching Opportunities:**
  * Persist `videoId` inside `lessonSchema` on first `getYoutubeVideo` lookup so subsequent lesson opens require zero YouTube API calls.
  * Project/omit `modules.lessons.content` in `GET /api/courses`.
* **What to Measure Before Optimizing:** P50/P95 response times for `/generate`, `/generate-lesson`, and `/youtube`; average document size in `courses`; YouTube API daily quota consumption; and Gemini token truncation rate.

---

## 15. Security and Privacy Review

### Observed Issues in the Repository
1. **Missing Ownership Check on `GET /api/youtube` (High):** `courseController.getYoutubeVideo` calls `Course.findById(courseId)` without `userId: req.user._id`, allowing an authenticated user who supplies another `courseId` to read/append to that course's `usedVideoIds`.
2. **Unescaped Regex in Course Search (Medium):** `getCourses` runs `new RegExp(q, 'i')` directly on user-supplied `q`, creating a ReDoS vector against the Node event loop.
3. **Wildcard CORS Policy (Medium):** `server.js` configures `app.use(cors())` without restricting origins to `FRONTEND_URL`.
4. **Prompt Injection Surface (Medium):** `aiService.js` interpolates `topic`, `courseTitle`, `moduleTitle`, and `lessonTitle` directly into Gemini prompts. While `courseController.js` restricts `topic` to 3–100 printable ASCII characters (reducing risk), structured prompt separation or safety filtering is absent.
5. **Unprotected Auth Endpoints & Account-Type Hint (Medium):** `/register`, `/login`, and `/forgot-password` have no `express-rate-limit` brute-force protection. Additionally, `forgotPassword` returns `isGoogleAccount: true` for Google users, leaking auth provider status for known emails.
6. **Stale Debug Route & Unfiltered Sort Parameter (Low):** `debugRoutes.js` is mounted at `/api/debug/reset-password` (currently returns 400 due to missing `:token`), and `getCourses` accepts arbitrary comma-separated `sort` fields without an allowlist.
7. **Token Storage & Revocation (Medium):** 30-day JWTs in `localStorage` cannot be revoked after password reset or suspected compromise.
8. **PII in Server Logs (Low):** `authController.js` and `emailService.js` log user email addresses on signup, login, reset attempts, and email sends (good practice: raw tokens and secrets are explicitly not logged).

### General Production Recommendations
* Add `helmet` security headers and restrict CORS to `process.env.FRONTEND_URL`.
* Add rate limiting on `/api/auth/*` routes, escape regex characters in `q`, and allowlist `sort` fields.
* Add `userId: req.user._id` to the `Course.findOne` query in `getYoutubeVideo`, and remove `debugRoutes.js`.
* Add `tokenVersion` on `User` (incremented on password reset) checked in `protect`, or migrate to short-lived JWTs + `HttpOnly` refresh cookies.

---

## 16. Testing and Quality Strategy

### Current State (Verified by Running Local Checks)
* **Existing Tests (`server/tests/`):**
  * `server/tests/auth.test.js`: 62 self-contained Node `assert` checks testing token generation helpers, local simulation functions (`simulateReset`, `simulateLogin`, `welcomeOnce`, `simulateForgotPwd`, `simulateResend`), source-code regex checks on controllers/routes/middleware, and `.env`/git checks. Running `npm test` in `server` executed `auth.test.js` with **61 passed | 1 failed** (the `git ls-files` check failed inside the sandboxed environment; also note its `JWT_SECRET is set in .env` check requires `server/.env` to exist, meaning it would fail in a clean CI runner).
  * `server/tests/courseController.test.js`: Monkey-patches `aiService.generateCourseStructure` and `Course.create` to test topic validation (7 valid topics, empty topic, >100 char topic). When run directly via `node tests/courseController.test.js`, all 9 validation cases printed `✔️`, **but the process hung indefinitely** because importing `courseController.js` starts a 60s `setInterval` without `.unref()`, and the test file catches assertion failures without calling `process.exit(1)`.
* **Untested Areas:**
  * No HTTP-level Supertest tests against Express routes/middleware (despite `README.md` claiming Jest/Supertest).
  * No tests for `generateLessonContent`, `getYoutubeVideo`, `getCourses`, `markLessonComplete`, `submitQuizScore`, `aiService`, `youtubeService`, `emailService`, or `googleAuth`.
  * Zero frontend unit, component, or E2E tests.
  * Running `npm run lint` in `client/` currently fails with **13 problems (11 errors, 2 warnings)**, including unused catch variables, unused `progressPercentage` in `CoursePage.jsx`, `react-refresh/only-export-components`, and `react-hooks/set-state-in-effect` in `AuthContext.jsx`.
* **CI Coverage (`.github/workflows/ci.yml`):** Only runs `client` `npm run build` and `node -c` syntax checks on 4 server files; does not run `npm test` or `npm run lint`.

### Recommended Realistic Testing Pyramid
1. **Unit Tests (Fast, Pure):** Extract validation, domain classification, AI JSON parsing/normalization, and YouTube candidate scoring into pure functions tested with Node's built-in `node:test` or Vitest/Jest.
2. **API Integration Tests:** Use `supertest` with `mongodb-memory-server` (or isolated test DB) and mocked `aiService`/`youtubeService`/`emailService` to verify auth flows, ownership checks, rate limiters, and 202 lock responses.
3. **Frontend Component & E2E Tests:** Add React Testing Library for `LessonRenderer` (quiz scoring/retry) and `LearningRoadmap`, plus a few Playwright smoke tests (signup/login, generate course, open lesson, submit quiz).

---

## 17. Deployment and Operations

* **Local Development:** `server` runs via `node --watch server.js` (`npm run dev` on port `3000` by default); `client` runs Vite dev server (`npm run dev` on port `5173`).
* **Environment Configuration:**
  * Backend reads `PORT`, `MONGODB_URI`, `JWT_SECRET`, `GEMINI_API_KEY`, `YOUTUBE_API_KEY`, `GOOGLE_CLIENT_ID`, `RESEND_API_KEY`, `EMAIL_FROM`, `FRONTEND_URL`, and `NODE_ENV`. `server.js` logs boolean presence diagnostics (never values) and throws immediately if `JWT_SECRET` or `GEMINI_API_KEY` is missing.
  * Frontend reads `VITE_API_URL` (`client/src/utils/api.js`) and `VITE_GOOGLE_CLIENT_ID` (`client/src/main.jsx`). Note: `README.md` inaccurately names `VITE_API_BASE_URL` instead of `VITE_API_URL`.
* **Build & Deployment:**
  * `client/dist/` exists in the workspace (built output, ignored by `.gitignore`), and `README.md` documents live deployments on **Vercel** (frontend) and **Render** (backend, running `node server.js`).
  * **Repository Gap:** No `Dockerfile`, `docker-compose.yml`, `vercel.json`, `render.yaml`, or Terraform/IaC files exist in the repository.
* **CI/CD:** `.github/workflows/ci.yml` triggers on push/PR to `main` or `master`, building `client` and syntax-checking 4 server files.
* **Database Migrations, Monitoring, Alerting, Rollback, Backups:** None exist in the repository. Logging consists exclusively of unstructured `console.log`/`warn`/`error` statements (including useful `[TIMING]` logs in `courseController.js` and `aiService.js`).

---

## 18. Current Strengths

* **Token Security Hygiene (`authController.js`):** Uses `crypto.randomBytes(32)` + SHA-256 hashing for email verification and password reset tokens, enforces single-use clearing, 1h/24h expiries, 60s resend cooldown, and prevents silent Google-to-local account merging (`409`).
* **Resilient Multi-Layer AI Fallbacks (`aiService.js`, `courseController.js`, `domainRoadmaps.js`):** Combines domain templates, strict JSON prompting, post-generation 4x4 normalization, single-retry on malformed lessons, and `minimalValidLesson` fallback so UI rendering rarely breaks.
* **Lazy Generation & In-Flight Deduplication (`courseController.js`, `LessonPage.jsx`):** Avoids upfront token/latency bloat by generating lessons on demand, backed by `generationMap` locks and `202` polling.
* **Thoughtful YouTube Relevance Scoring (`youtubeService.js`):** Multi-query semantic cleaning, non-educational keyword filtering, trusted channel weighting, and per-course `usedVideoIds` deduplication.
* **Rich, Printable Lesson UX (`LessonRenderer.jsx`, `LearningRoadmap.jsx`, `index.css`):** Supports 9 callout styles, Prism syntax highlighting, interactive quiz grading with explanations, PNG roadmap export, and dedicated `@media print` styling.

---

## 19. Current Limitations and Technical Debt

### Critical
* **Authorization Gap on YouTube Proxy (`courseController.getYoutubeVideo`):** `Course.findById(courseId)` does not filter by `userId: req.user._id`.
  * *Impact:* Cross-user tampering/disclosure of `usedVideoIds` for known course IDs. *Improvement:* Scope query with `{ _id: courseId, userId: req.user._id }`. *Acceptable now?* No—trivial 1-line fix.
* **Broken/Non-Terminating Test Suite & Failing Client Lint:** `auth.test.js` relies on `.env` and `git`, `courseController.test.js` hangs indefinitely on `setInterval` and swallows failures, and `client` ESLint fails with 11 errors.
  * *Impact:* Regressions go undetected; CI cannot run `npm test` or `npm run lint`. *Improvement:* Add `.unref()` to `setInterval`, fix `courseController.test.js` exit codes, decouple tests from `.env`/`git`, and fix client lint errors. *Acceptable now?* High risk even for an MVP.

### High
* **Single-Node State (`generationMap`, `express-rate-limit`):** In-memory locks and rate limits do not work across multiple instances or restarts.
  * *Impact:* Duplicate AI calls and bypassed limits under horizontal scaling. *Improvement:* Move locks and rate limits to Redis. *Acceptable now?* Acceptable on a single Render instance, blocks scaling.
* **Unbounded List Payloads & No Per-Lesson Video Caching:** `GET /api/courses` returns full lesson content arrays, and `VideoBlock` re-queries YouTube on every lesson open without saving `lesson.videoId`.
  * *Impact:* Slow home/sidebar loads and rapid YouTube API quota exhaustion. *Improvement:* Add `.select('-modules.lessons.content')` to `getCourses` and save `videoId` on `lessonSchema`. *Acceptable now?* Fix before onboarding real users.
* **Missing Auth Rate Limiting & Regex Escaping:** `/login`, `/register`, `/forgot-password` lack rate limiters; `getCourses` `q` param builds an unescaped `RegExp`.
  * *Impact:* Brute-force and ReDoS exposure. *Improvement:* Add auth rate limiters and escape regex metacharacters.

### Medium
* **README vs. Implementation Drift:** `README.md` cites `Jest`/`Supertest`, `VITE_API_BASE_URL`, and non-existent `/complete` & `/progress` routes.
* **AI Truncation & Domain Blind Spots:** The intended `maxOutputTokens: 1500` cap is passed as `requestOptions` (2nd arg of `generateContent`) so it is likely silently ignored (verified against the installed SDK signature; confirm with a live call), and no JSON mode/`responseSchema` is used, so truncation or malformed JSON is handled only by retry + fallback; `minimalValidLesson` fallback uses tech/DSA wording even for non-tech topics; `detectDomain` lacks common topics like `rust`, `typescript`, `sql`.
* **Course Schema / Controller Mismatches:** `Course.source` is never set; `topic` validation trims into `trimmed` but saves untrimmed `topic`; `generateCourse` locks on raw `topic` before validation; `markLessonComplete`/`submitQuizScore` use non-atomic `save()`.
* **Frontend Cleanup:** Unused `html2pdf.js`/`jspdf`/`html2canvas` packages, unused `progressPercentage` in `CoursePage.jsx`, and `SideBar` collapsed icons lacking click handlers.

### Low
* **Dead Code & Unused Files:** `server/services/courseService.js`, `server/routes/debugRoutes.js`, `server/testAI.js`, `server/scratch/*`, unused `openai` dependency.
* **Process Crash Handling:** `server.js` logs `uncaughtException`/`unhandledRejection` without graceful shutdown.

---

## 20. Production Readiness Gap

Moving Text-to-Learn from an MVP/portfolio app to a production-grade multi-user service requires closing gaps across:
* **Security:** Restrict CORS to `FRONTEND_URL`, add `helmet`, enforce ownership on `/api/youtube`, escape search regexes, add rate limiting to auth endpoints, validate `sort` fields, and introduce `tokenVersion` or refresh-cookie revocation.
* **Reliability & Observability:** Replace console logs with structured JSON logging (e.g., Pino) + request IDs, add `/health` and `/ready` endpoints, monitor Gemini/YouTube error rates and fallback rates (`Course.source`), and configure graceful shutdown on `uncaughtException`.
* **Cost & Quota Controls:** Persist `lesson.videoId` to avoid repeated YouTube searches, enforce per-user or global daily AI/YouTube budget caps, fix the `generationConfig` placement (move it into `getGenerativeModel({ generationConfig })`) and enable Gemini `responseSchema` JSON mode.
* **Data & Scalability:** Project out `content` in `GET /api/courses`, use atomic MongoDB updates for progress/quizzes, externalize `generationMap` and rate limits to Redis when scaling beyond 1 instance, and add course deletion + account deletion (GDPR/privacy).
* **Testing & CI/CD:** Run automated unit/integration tests and ESLint in GitHub Actions, verify deployment configs (`render.yaml`/`vercel.json`), and document MongoDB Atlas automated backups/PITR.

---

## 21. Improvement Roadmap

### Immediate: Next 1–2 Weeks
1. **Fix `getYoutubeVideo` ownership check, search regex escaping, `CORS` allowlist, and remove `debugRoutes.js`**
   * *Why:* Closes immediate IDOR, ReDoS, and dead-route security gaps. *Impact:* High security gain. *Complexity:* Low. *Dependencies:* None. *Success:* Verified via integration tests returning 404/403 on cross-user `courseId` and safe handling of special characters in `q`.
2. **Persist `lesson.videoId` and exclude `modules.lessons.content` in `GET /api/courses`**
   * *Why:* Eliminates redundant YouTube quota burn and shrinks list payloads. *Impact:* Major latency and quota savings. *Complexity:* Low. *Dependencies:* Update `getYoutubeVideo` + `VideoBlock` or pass `moduleIndex`/`lessonIndex`. *Success:* Zero YouTube API calls on repeat lesson views; smaller `/api/courses` response size.
3. **Fix test runner hang (`setInterval(...).unref()`), client ESLint errors, and README discrepancies**
   * *Why:* Makes `npm test` and `npm run lint` runnable in CI. *Impact:* Restores automated quality gates. *Complexity:* Low. *Dependencies:* None. *Success:* CI runs `npm test` and `npm run lint` with exit code 0.

### Near Term: Next 1–2 Months
1. **Use Gemini Structured Outputs (`responseSchema`), Fix `generationConfig` Placement + Domain Fallbacks**
   * *Why:* Reduces JSON parsing failures, prevents truncation, and avoids tech-centric fallback text on non-tech lessons. *Impact:* Higher AI lesson quality and lower retry rate. *Complexity:* Medium. *Dependencies:* `@google/generative-ai` schema config. *Success:* Lower fallback/retry rate tracked via `Course.source`.
2. **Add Real Integration Tests (`supertest` + in-memory MongoDB) & Structured Logging (Pino)**
   * *Why:* Replaces source-regex simulation tests with real HTTP/DB verification and provides searchable production telemetry. *Impact:* High confidence on refactors and faster debugging. *Complexity:* Medium. *Dependencies:* Dev test dependencies. *Success:* 100% route coverage for auth and course workflows in CI.
3. **Auth Hardening (Auth Rate Limits, `tokenVersion` Revocation, Account Deletion, Course Deletion)**
   * *Why:* Protects login/signup from brute force, invalidates old JWTs after password resets, and supports user data lifecycle. *Impact:* Production-grade security and privacy hygiene. *Complexity:* Medium. *Dependencies:* `User` schema update. *Success:* Confirmed 429 on brute-force attempts and 401 on pre-reset JWTs.

### Medium Term: Next 3–6 Months
1. **Redis-Backed Distributed Locks, Rate Limiting, and Async Background Course Pre-Generation**
   * *Why:* Unlocks horizontal scaling across multiple backend instances and lets users optionally pre-generate a whole course or export a full-course PDF. *Impact:* Eliminates single-node bottleneck and improves UX. *Complexity:* High. *Dependencies:* Redis + worker process (e.g., BullMQ). *Success:* Multi-replica deployment passes concurrent load tests without duplicate AI calls.
2. **Extract `Lesson` / `Progress` Collections & Add Public/Shared Courses**
   * *Why:* Enables larger courses without hitting document bloat and allows learners to share or reuse existing curricula (reducing redundant AI calls). *Impact:* Lower AI cost per active learner and richer product utility. *Complexity:* High. *Dependencies:* Data migration script for existing `Course` documents. *Success:* Zero migration data loss and measurable cache/reuse hit rate on popular topics.

---

## 22. Metrics That Should Be Tracked

*(Note: No metrics or telemetry are currently collected in the repository; the values below are recommended targets to instrument.)*

* **Product Metrics:** Course generation completion rate, percentage of generated lessons opened per course, lesson completion rate, quiz attempt/pass rate (>=80%). *Why:* Measures whether generated curricula actually retain learners beyond Phase 1.
* **AI Quality Metrics:** `Course.source` distribution (`ai` vs `repaired` vs `fallback`), lesson validation retry rate, `minimalValidLesson` fallback rate, JSON truncation rate. *Why:* Directly detects prompt regressions or Gemini model drift.
* **Performance Metrics:** P50/P95 latency for `/generate`, `/generate-lesson`, `/youtube`, and `/api/courses`, plus Gemini `aiDuration` and DB query duration. *Why:* Pinpoints whether latency comes from Gemini, YouTube fallbacks, or MongoDB payloads.
* **Reliability Metrics:** 5xx/502 error rate, `generationMap` `202` collision rate, Resend email delivery failure rate, YouTube hardcoded fallback (`PkZNo7MFNFg`) rate. *Why:* Alerts on degraded external dependencies before users churn.
* **Cost Metrics:** Gemini input/output tokens per course and per lesson, YouTube Data API daily quota units consumed per active user. *Why:* Controls variable unit economics per learner.
* **Security Metrics:** Failed login/reset/verification attempts (401/403/429), `generateLimiter` 429 hits, cross-tenant 404s. *Why:* Surfaces brute-force attempts and scraping abuse.

---

## 23. Key Project Stories for Interviews

*(Note: Because git commit history and author retrospectives are not included in this summary, each item below is framed as an evidence-grounded discussion framework.)*

### 1. Splitting Generation into Two Phases to Solve Latency and Waste
* **Context:** Generating a full 16-lesson + 3-assessment course in one Gemini request would be slow, expensive, and prone to token truncation.
* **Challenge:** Give learners an immediate visual curriculum while still delivering deep, structured lessons with code and quizzes.
* **Decision:** Built a two-phase flow in `courseController.js` and `aiService.js`: `POST /generate` creates a 4x4 + 3 skeleton first, and `POST /generate-lesson` lazily populates `lesson.content` on demand and sets `isGenerated: true`.
* **Result:** Fast initial roadmap creation and zero AI spend on unopened lessons.
* **Learning:** Lazy generation shifts complexity to the lesson-opening transition, requiring concurrency locks (`generationMap`) and client polling (`202`).
* **Follow-up Improvement:** Add optional background pre-generation for upcoming lessons while the user reads Lesson 1.

### 2. Combining Curated Domain Templates with LLM Post-Validation
* **Context:** Unconstrained LLM prompts can hallucinate inconsistent module counts or unparseable JSON that breaks frontend rendering.
* **Challenge:** Keep curricula domain-appropriate across coding, cooking, fitness, and general topics while guaranteeing UI layout invariants.
* **Decision:** Added keyword classification (`detectDomain`), 8 baseline templates (`domainRoadmaps.js`), JSON cleaning, and controller-level 4x4 normalization + Module 5 assessment injection.
* **Result:** Predictable 5-module UI and graceful degradation if Gemini fails.
* **Learning:** Deterministic guardrails around probabilistic outputs are essential—but keyword heuristics (`rust` missing from `tech`) and generic tech fallbacks need continual tuning.
* **Follow-up Improvement:** Adopt Gemini `responseSchema` structured outputs and domain-neutral fallback lessons.

### 3. Handling Concurrent Double-Triggers Without Redis
* **Context:** React StrictMode, slow AI responses, and impatient clicks can trigger duplicate `POST /generate` or `/generate-lesson` calls for the same resource.
* **Challenge:** Prevent duplicate MongoDB courses and double Gemini billing while keeping infrastructure minimal.
* **Decision:** Implemented an in-memory `generationMap` lock with a 60s TTL returning HTTP `202` (`generating`), paired with a 3-second polling loop in `LessonPage.jsx` and `p-queue` (`concurrency: 2`).
* **Result:** Single-instance protection with zero extra infrastructure.
* **Learning:** Process-local locks do not scale horizontally and an un-`unref()`ed cleanup `setInterval` caused CLI test processes to hang.
* **Follow-up Improvement:** Move locks to Redis when scaling beyond one Render instance and `.unref()` the cleanup timer.

### 4. Building a Resilient Multi-Query YouTube Search & Deduplication Pipeline
* **Context:** LLMs frequently hallucinate broken YouTube URLs or suggest repetitive videos across lessons.
* **Challenge:** Surface relevant, playable educational videos per lesson using YouTube Data API v3.
* **Decision:** Built `youtubeService.js` to strip generic filler words, run sequential fallback queries, filter out shorts/music/reactions, boost trusted educational channels (+15), exclude `course.usedVideoIds`, and fall back safely.
* **Result:** Higher educational relevance without duplicate videos within a course.
* **Learning:** Not persisting `videoId` back onto `lessonSchema` causes repeated YouTube quota consumption on revisits, and `getYoutubeVideo` missed a `userId` ownership filter on `Course.findById`.
* **Follow-up Improvement:** Persist `lesson.videoId` once resolved and enforce `{ _id: courseId, userId: req.user._id }`.

### 5. Securing Local Verification, Password Resets, and Google OAuth Collisions
* **Context:** Adding local email verification and password reset alongside Google Sign-In introduced token-handling and account-takeover edge cases.
* **Challenge:** Keep tokens safe in MongoDB, prevent user enumeration, and avoid silent hijacking between Google and local accounts.
* **Decision:** Generated 256-bit random tokens with `crypto.randomBytes(32)`, stored only SHA-256 hashes, enforced single-use clearing and cooldowns, and returned HTTP `409` if Google Sign-In matched an existing `local` account.
* **Result:** Verified token hygiene covered by 61 passing checks in `auth.test.js`.
* **Learning:** Keeping `local` and `google` accounts strictly separated prevents security ambiguities, even though it adds minor UX friction for users wanting to switch sign-in methods.
* **Follow-up Improvement:** Add authenticated account linking and auth endpoint rate limiting.

### 6. Simplifying Client PDF Export After Dependency Bloat
* **Context:** Learners wanted to export lessons as PDFs and roadmaps as images.
* **Challenge:** Client-side HTML-to-PDF libraries (`html2pdf.js`, `jspdf`, `html2canvas`) often struggle with dark themes, long code blocks, and page breaks.
* **Decision:** `LessonRenderer.jsx` switched `downloadPDF()` to native `window.print()` backed by a thorough `@media print` stylesheet in `index.css` (while `LearningRoadmap.jsx` uses `html-to-image` `toPng`).
* **Result:** Crisp, light-mode paginated printouts without fragile canvas rasterization—though the legacy PDF packages remain in `client/package.json`.
* **Learning:** Native browser print CSS often beats JS PDF generation for text-heavy documents, and unused dependencies should be pruned promptly.
* **Follow-up Improvement:** Remove unused PDF packages from `client/package.json`.

---

## 24. Facts, Inferences, and Assumptions

### Verified from the Repository
* Backend is Express 5 + Mongoose 9 + Node.js; frontend is React 19 + Vite 8 + React Router 7.
* `aiService.js` uses `@google/generative-ai` (`gemini-2.5-flash`; a `maxOutputTokens: 1500` config is written but passed as `requestOptions`, so likely ignored) behind a `p-queue` with `concurrency: 2`.
* Courses are normalized to 4 modules x 4 lessons + `"Module 5: Final Assessment"` (3 assessments).
* `generateLimiter` limits `/generate` and `/generate-lesson` to 10 requests/hour per `req.user._id` (`skipFailedRequests: true`).
* `authController.js` stores SHA-256 hashes of 32-byte random verification/reset tokens, issues 30-day JWTs, and returns `409` on Google-to-local email collision.
* `server/tests/auth.test.js` and `server/tests/courseController.test.js` use Node's `assert` (not Jest/Supertest); running `auth.test.js` in sandbox gave 61 passed / 1 failed (`git ls-files`); `courseController.test.js` passed 9 validation prints and hung on `setInterval`; `client` `npm run lint` failed with 11 errors, 2 warnings.
* `getYoutubeVideo` uses `Course.findById(courseId)` without `userId`; `debugRoutes.js` is mounted at `/api/debug`; `openai`, `courseService.js`, `html2pdf.js`, `jspdf`, and `html2canvas` are unused in `src/` / `server/`.
* `client/src/utils/api.js` reads `VITE_API_URL` (contrary to `README.md`'s `VITE_API_BASE_URL`).

### Strongly Inferred
* Two-phase lazy generation was likely chosen to balance Gemini latency/quota and prevent HTTP timeouts on Render. The `README.md` claim that `maxOutputTokens` is 1500 is not actually enforced by the code as written.
* `window.print()` replaced `html2pdf.js` in `LessonRenderer.jsx` because `.html2pdf__page-break` and `@media print` coexist in `index.css` while `html2pdf.js` is unimported.
* `README.md` reflects an earlier/aspirational state of the project (Jest/Supertest, `/complete` & `/progress` routes) that was not updated after controller/test refactors.

### Assumptions Requiring Confirmation
* **Production Deployment Status & Traffic:** `README.md` lists live Vercel and Render URLs, but no deployment configs or traffic metrics exist in the repository; interview discussions assume an early-stage, single-instance deployment with moderate traffic.
* **Author Motivation & Future Priorities:** Confirm with the project owner whether the primary target audience is software interview candidates or general learners, and which roadmap items align with actual product plans.
* **MongoDB Atlas & Resend Domain State:** Confirm whether production uses a verified Resend domain or remains on the testing domain, and whether MongoDB Atlas automated backups are enabled.
