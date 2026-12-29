# Senior-Level Interview Q&A: Text-to-Learn

> Answers are written in first person. They are grounded in the repository (see `overview.md`). Where the repository has no evidence (traffic, deployment settings, historical motives), the answer says so rather than inventing numbers.

---

## 1. Question

Why build this as a persistent course platform instead of just a chat interface on top of Gemini? What is the scope of the MVP and what did you deliberately leave out?

### What the Interviewer Is Testing

Product judgment: whether you can justify the extra engineering (auth, persistence, progress) against the simpler alternative, and whether you can draw a scope boundary.

### Strong Answer

A chat reply is stateless: no syllabus, no progress, no repeatable assessment. The product value I wanted was *structure plus state*, so the core object is a `Course` document (`server/models/Course.js`) holding modules, lessons, `completedLessons` and `quizScores` per user. Scope is deliberately narrow: topic in, 4×4 curriculum plus a 3-tier final assessment out, lessons generated on demand, one matched YouTube video per lesson, 5-question quizzes, progress tracking, and two sign-in methods.

I left out sharing/public courses, course deletion, editing a generated outline, admin tooling, payments and any analytics. The trade-off is that the persistence layer (auth, email verification, ownership checks) is a large share of the code compared with the AI call itself. I accepted that because without accounts the progress feature has nowhere to live. I would reconsider scope if usage data showed people only use the outline and never open lessons; in that case the persistence investment would be less justified. I'd validate with the lesson-open rate and lesson-completion rate, which are not instrumented today.

### Likely Follow-Up

"If users just want answers, isn't this over-engineered?" / "Who is the user, concretely?"

### Strong Follow-Up Direction

Agree the evidence of demand is not in the repo. Point to the code signals for the audience (interview-tip and complexity callouts, Prism highlighting) but state it is an inference to confirm. Propose a measurable check: percentage of generated lessons actually opened and completed.

### Red Flags to Avoid

Claiming real user numbers or market size. Saying "it's better than ChatGPT". Presenting unimplemented ideas (sharing, admin) as roadmap commitments.

---

## 2. Question

Walk me through the architecture and explain why a single Express monolith is a defensible choice here.

### What the Interviewer Is Testing

Ability to describe a system clearly and justify "boring" architecture against microservices pressure.

### Strong Answer

It is a React 19/Vite SPA talking JSON over HTTPS to one Express 5 service backed by MongoDB via Mongoose. Inside the server, routes (`routes/`) hand off to controllers (`controllers/`), which call three services: `aiService` (Gemini, domain roadmaps), `youtubeService`, and `emailService` (Resend). External dependencies are Gemini, YouTube Data API v3, Resend and Google OAuth.

A monolith is reasonable because there is one team, one data store, no independently scaling workload, and every request is short-lived I/O to a third party. Splitting AI generation into its own service would add network hops and deployment overhead without isolating anything that currently scales independently. The cost is that AI latency lives inside HTTP request lifecycles and state like `generationMap` lives in process memory, which blocks horizontal scaling. I'd extract a worker only when I add background pre-generation, because that is the first workload with a different scaling profile. I'd validate by watching p95 latency of `/generate-lesson` and whether request threads are starved.

### Likely Follow-Up

"Where is your business logic?" / "What is the boundary between controller and service?"

### Strong Follow-Up Direction

Be honest: `courseController.generateCourse` mixes validation, 4×4 normalization and persistence; the normalization would be more testable as a pure function in a service. Say you'd extract it first.

### Red Flags to Avoid

"Microservices don't scale." Claiming a clean layered architecture; the controller holds real business rules. Claiming deployment is containerized (no Dockerfile exists).

---

## 3. Question

You generate only the outline up front and each lesson on first open. Why, and what complexity did that create?

### What the Interviewer Is Testing

Understanding of a core trade-off: latency/cost versus UX consistency and concurrency handling.

### Strong Answer

Generating 19 lessons in one request would be slow, expensive, and fragile (one malformed JSON fails everything), and users often never open every lesson. So `POST /api/courses/generate` creates the skeleton (`isGenerated: false` per lesson) and `POST /generate-lesson/:id/:m/:l` fills `objectives`, `content` and sets `isGenerated: true` via an atomic `findOneAndUpdate` on the positional path. A reopened lesson is served straight from MongoDB.

The complexity moves to the lesson-open moment: a loading state, double-trigger protection (`generationMap` returns 202 and `LessonPage.jsx` polls every 3s), and rate limiting (10/hour/user across both generation endpoints). That means a single heavy reader can burn the hourly quota quickly, which is a real UX limit. Alternatives are background pre-generation of the next lesson while the learner reads the current one, or full pre-generation via a queue. I'd switch when the loading wait shows up as drop-off; I'd measure lesson-open to first-render latency and abandonment during generation.

### Likely Follow-Up

"The user opens lesson 1 and hits the rate limit on lesson 11 — is that acceptable?"

### Strong Follow-Up Direction

Concede the 10/hour limit applies to the combination of course and lesson generation and is a cost-protection choice, not a tuned number. README says 5/hour; the code says 10, so I'd flag that doc drift. Propose separate budgets for outline vs lessons and a daily quota based on measured cost.

### Red Flags to Avoid

Claiming lessons generate "instantly". Ignoring the rate-limit interaction. Claiming a job queue exists.

---

## 4. Question

You mix curated domain roadmaps with LLM generation, then force the result to exactly 4×4. Defend that, and tell me what is brittle about it.

### What the Interviewer Is Testing

Judgment on constraining probabilistic output with deterministic guardrails.

### Strong Answer

The UI (`LearningRoadmap.jsx`) and the data shape assume a predictable structure, and the LLM alone is inconsistent on counts and title quality. So `aiService.detectDomain` scores keywords across 15 domains, `domainRoadmaps.js` supplies a baseline roadmap that is injected in the prompt, and `courseController.generateCourse` repairs the result: pads or trims to 4 modules and 4 lessons, fills missing titles, and appends "Module 5: Final Assessment". If Gemini fails, `generateCourseStructure` returns the template itself, so the user still gets a course.

Brittle points: `detectDomain` uses substring matching, so short keywords like `ai` can match inside unrelated words, and common topics like `rust`, `typescript` or `sql` are not in the lists and fall into `general`. Also the schema has a `source` field (`ai | repaired | fallback`) that is never set, so I can't tell how often the fallback fires. The rigid 4×4 shape is a product limitation for small or very large topics. I'd improve it by using Gemini structured output with a `responseSchema`, setting `source`, and replacing keyword matching with an LLM or embedding-based classifier once I can measure misclassification. Success metric: share of courses with `source: 'ai'`.

### Likely Follow-Up

"Why not let the model decide module count?"

### Strong Follow-Up Direction

The decision was UI and validation simplicity. Say it could be relaxed if the roadmap UI is already data-driven (it maps over `course.modules`), so the 4×4 constraint is mostly a prompt and controller rule, not a hard UI limit.

### Red Flags to Avoid

Saying domain detection is "AI-powered" (it is keyword substring scoring). Claiming `source` tracking works.

---

## 5. Question

Walk me through your prompt and output-handling design. How do you deal with hallucinations, malformed JSON and output limits?

### What the Interviewer Is Testing

Practical LLM engineering: validation, retries, fallbacks, and honest awareness of gaps.

### Strong Answer

Prompts in `aiService.js` are role-based with strict rules: exact counts, a JSON schema example, concise paragraphs, separate prompts for tech lessons, non-tech lessons (no code), and assessments (10 MCQs only). Output handling: strip markdown fences, `JSON.parse`, then validate (content array, at least 5 MCQs, at least 3 headings for non-assessment lessons). On failure it retries once, then returns a hand-written `minimalValidLesson`. Calls go through a `p-queue` with concurrency 2.

Honest gaps: I do not use JSON mode or `responseSchema`, so I rely on regex fence stripping. I also found that `maxOutputTokens: 1500` is passed as the second argument to `generateContent`, which in this SDK is `requestOptions`, so the cap is most likely not applied; it should go into `getGenerativeModel({ generationConfig })`. Factual hallucination is not addressed at all: there is no grounding or review step, and the MCQ `answer` index is not cross-checked against the options. Also `minimalValidLesson` talks about algorithms and memoization regardless of topic, which would look wrong for a cooking course. I'd add a schema-constrained output, validate `answer` bounds, topic-neutral fallbacks, and an offline eval set to track fallback and retry rate.

### Likely Follow-Up

"How would you evaluate lesson quality?" / "How would you stop a bad MCQ key?"

### Strong Follow-Up Direction

Propose a golden set of topics, automated structural checks (counts, answer index in range, no duplicate options), an LLM-as-judge for correctness with spot human review, and a user feedback signal (thumbs on lessons). Be clear none of this exists.

### Red Flags to Avoid

Claiming the token cap works. Claiming the model is "grounded" or that hallucinations are handled. Saying prompts guarantee valid JSON.

---

## 6. Question

Why did you embed modules and lessons inside a single `Course` document, and what breaks as courses grow?

### What the Interviewer Is Testing

Data modelling trade-offs in a document store, including payload and update patterns.

### Strong Answer

The course tree is always read as a unit, content blocks are heterogeneous (`content: [Mixed]`), and I wanted one read per course page. Embedding gives me that and avoids joins; positional updates (`modules.${m}.lessons.${l}.content`) make lesson generation an atomic single-document write. Ownership is simple via `userId` plus a `{ userId, createdAt }` index.

What breaks: `getCourses` returns whole documents including all generated lesson content, though the sidebar only needs `_id` and `title`. That payload grows with usage. A single document also approaches MongoDB's 16 MB limit only with extreme growth, which is unlikely now, but it is a ceiling. Progress writes (`completedLessons`, `quizScores`) use read-modify-`save()`, which can lose concurrent updates. And `Mixed` content has no schema enforcement. Immediate fix: `.select('-modules.lessons.content')` on the list endpoint and a `videoId` write-back. Later: split lessons and per-user progress into their own collections, which also enables shared courses. I'd measure average document size and list response size first.

### Likely Follow-Up

"What happens if two users share a course?"

### Strong Follow-Up Direction

Today a course is owned by one user, so progress inside the course is single-tenant. Shared courses would force separating content from progress. Mention a migration script as the cost.

### Red Flags to Avoid

Saying embedding is always better for Mongo. Not mentioning the list payload issue. Inventing document sizes.

---

## 7. Question

Critique your API design. What would you change before exposing it to other clients?

### What the Interviewer Is Testing

Interface consistency, contracts, validation and documentation discipline.

### Strong Answer

Strengths: resource-style routes, auth middleware on all course routes, pagination with a capped `limit`, and consistent token-based flows. Weaknesses I can point to in the code: no versioning; error shapes differ (`{ message }` in auth, `{ error }` and `{ success:false, error }` in courses); validation is hand-written per controller with no schema library; `GET /youtube` is registered twice (`/api/youtube` and `/api/courses/youtube`); `sort` accepts arbitrary fields; and the `README.md` documents `PUT /complete/...` and `GET /progress/:id` which do not exist (actual routes are `POST /:id/progress` and `POST /:id/quiz`). Progress is a toggle on POST, not idempotent.

Before external exposure I'd add `/v1`, a single error envelope, schema validation (zod or similar) on bodies and params, an allowlist for sort fields, an idempotent `PUT` for lesson completion state, an OpenAPI spec, and remove the dead `/api/debug` route. I'd validate with contract tests generated from the spec.

### Likely Follow-Up

"Why is toggle a problem?"

### Strong Follow-Up Direction

A retried request flips the state back; with unreliable networks the client's optimistic update and the server can diverge. A `PUT { completed: true }` is safe to retry.

### Red Flags to Avoid

Claiming the API is RESTful and consistent. Trusting the README as the source of truth.

---

## 8. Question

Explain your authentication design, in particular the 30-day JWT in localStorage. Would you ship that?

### What the Interviewer Is Testing

Security reasoning about session handling and trade-offs.

### Strong Answer

`authController.generateToken` signs `{ id }` with `JWT_SECRET` for 30 days; `AuthContext.jsx` stores the user object and token in `localStorage`; `authMiddleware.protect` verifies the token, loads the user from MongoDB on every request, and blocks unverified local accounts. This was simple for a Vercel-frontend/Render-backend split because it avoids cross-site cookie and CSRF configuration. The server also fails fast if `JWT_SECRET` is missing, rather than using a fallback.

Weaknesses: any XSS can exfiltrate the token (mitigated somewhat since lesson content is rendered as React text, not `dangerouslySetInnerHTML`, though I haven't audited every path), tokens cannot be revoked (not even after a password reset), and there is no refresh flow. README acknowledges no refresh tokens. For production I'd use a short-lived access token plus an HttpOnly, SameSite refresh cookie, or add a `tokenVersion` on `User` that is incremented on password reset and checked in `protect`. I'd add rate limits on `/login`, `/register`, `/forgot-password`, which currently have none. The per-request user lookup costs a DB read but gives me immediate enforcement of verification status.

### Likely Follow-Up

"Cookies vs localStorage, what changes for CSRF?"

### Strong Follow-Up Direction

HttpOnly cookies remove token theft via XSS but introduce CSRF risk, so I'd need SameSite settings and possibly CSRF tokens, and CORS with credentials restricted to the exact frontend origin.

### Red Flags to Avoid

"JWT is stateless so it's secure." Claiming logout invalidates tokens (it only clears localStorage). Claiming brute-force protection exists.

---

## 9. Question

How do you handle email verification, password reset, and the collision between Google and email/password accounts?

### What the Interviewer Is Testing

Depth on account lifecycle security and edge cases.

### Strong Answer

Verification and reset tokens are `crypto.randomBytes(32)` hex; only the SHA-256 hash is stored, so a database leak does not yield usable links. Tokens are single-use (cleared on success), expire in 24 hours (verify) or 1 hour (reset), and resend has a 60s cooldown. `forgotPassword` and `resendVerification` return the same message for unknown emails to limit enumeration. For Google, `googleAuth` verifies the ID token server-side with the expected audience and `email_verified`. If a local account already exists for that email and is not linked, it returns 409 instead of silently merging, which blocks a pre-registration takeover pattern.

Gaps: `forgotPassword` returns `isGoogleAccount: true`, which leaks account type; the password rule is only 6 characters; there is no throttling on auth endpoints; and users with a local account cannot link Google without a dedicated flow. A constant-time comparison isn't needed here because lookup is by hash in the DB. I'd add authenticated account linking and drop the `isGoogleAccount` leak (show it only in the email). Test coverage exists for the logic in `auth.test.js`, but many of those tests simulate the logic rather than call the real controller.

### Likely Follow-Up

"Why SHA-256 instead of bcrypt for tokens?"

### Strong Follow-Up Direction

The tokens are 256-bit random, so brute force is infeasible and a fast hash is fine; slow hashes matter for low-entropy passwords. Passwords use bcrypt.

### Red Flags to Avoid

Claiming the tests exercise the real controller end-to-end. Claiming enumeration is fully prevented (login/register responses still reveal existence).

---

## 10. Question

Where are your authorization boundaries, and where do they leak?

### What the Interviewer Is Testing

Object-level authorization awareness (IDOR), and honesty about a real bug.

### Strong Answer

Most course handlers scope by owner: `getCourseDetails`, `generateLessonContent`, `markLessonComplete`, and `submitQuizScore` query `{ _id, userId: req.user._id }`, and `getCourses` filters by `userId`. The leak is `getYoutubeVideo`: it calls `Course.findById(courseId)` with no owner filter, so any authenticated user who knows another course's ObjectId can read its `usedVideoIds` influence and append to that course's list via `course.save()`. Impact is limited (video IDs, not content) and ObjectIds are not secret but are hard to guess, yet it is still a broken object-level check. The fix is a one-liner: `findOne({ _id: courseId, userId: req.user._id })`.

I'd add an integration test with two users asserting 404 on cross-user access for every `:id` route, since that class of bug is easy to reintroduce. There are also no roles; there is only a single user level, which is fine until admin features exist.

### Likely Follow-Up

"How would you find other places like this?"

### Strong Follow-Up Direction

Grep for `findById` and any model query that doesn't include `userId`; add a repository helper `findOwnedCourse(id, user)` so the filter can't be forgotten.

### Red Flags to Avoid

Downplaying it as "not important because IDs are random". Claiming all routes are scoped.

---

## 11. Question

What breaks at 10× load, and what is the first thing you'd change?

### What the Interviewer Is Testing

Scalability reasoning grounded in actual bottlenecks.

### Strong Answer

The repository has no load data, so I reason from the design. Likely first bottlenecks: (1) Gemini throughput: `p-queue` concurrency 2 per process serializes calls, so queueing delay grows quickly under concurrent lesson generation; (2) YouTube quota: each lesson view can trigger up to several `search.list` calls (100 quota units each) because `lesson.videoId` is never persisted; (3) `GET /api/courses` payload growth; (4) a DB user lookup on every authenticated request. State that blocks scaling out: `generationMap` and the default in-memory rate-limit store are per process.

First change: persist the video ID on the lesson and exclude `content` from list queries, since those are cheap and cut both cost and payload. Second: move locks and rate limits to Redis before adding a second instance. Third: a job queue for generation so request threads aren't held open. I'd measure p95 latency per endpoint, queue wait time, YouTube quota consumption, and document size before choosing, rather than guessing.

### Likely Follow-Up

"Why not just raise p-queue concurrency?"

### Strong Follow-Up Direction

It helps until you hit the provider's rate limit or per-key quota; the right number comes from the quota and observed 429s. It also does not fix the multi-instance problem.

### Red Flags to Avoid

Stating requests-per-second capacity numbers. Proposing Kubernetes/microservices as the first step.

---

## 12. Question

Tell me about concurrency and consistency: duplicate generation, progress toggles, quiz scores.

### What the Interviewer Is Testing

Race-condition awareness and knowledge of atomic operations.

### Strong Answer

Duplicate generation is guarded by `generationMap` with a 60s TTL, keyed by `course_<user>_<topic>` or `lesson_<id>_<m>_<l>`; duplicates get 202 and the client polls. Lesson writes are atomic via `findOneAndUpdate` with `$set`. Problems: the lock is process-local; for courses the lock key is set before validation and uses the raw topic, so differently-cased or spaced topics bypass it and each creates a course; and `isGenerated` is not re-checked in the update filter, so two instances could both generate and the last write wins (harmless but wasteful).

Progress and quiz updates use read-modify-`save()`: two simultaneous requests for the same course can overwrite each other, and the progress route is a toggle, so a retried request undoes itself. Better: `$addToSet`/`$pull` for completion, `$max` and `$inc` for quiz score and attempts, or a conditional update with `isGenerated: false` in the filter. Test: fire parallel requests in an integration test and assert final state. At the current single-user-per-course usage the practical risk is low, which is why I accepted it for the MVP.

### Likely Follow-Up

"Mongoose has versioning; doesn't it protect you?"

### Strong Follow-Up Direction

Mongoose `__v` versioning only guards arrays under certain operations (it's not a general optimistic lock) and the code `select`s `-__v` on some reads; I wouldn't rely on it, atomic operators are clearer.

### Red Flags to Avoid

Claiming the lock is distributed. Claiming no race exists because "it's one user".

---

## 13. Question

An external dependency fails: Gemini, YouTube, Resend, or MongoDB. What does the user see in each case?

### What the Interviewer Is Testing

Failure-mode analysis and user-visible degradation, including hidden failures.

### Strong Answer

Gemini on outline: errors fall back to the domain template, so the user gets a generic but valid course, silently (no `source` flag). Gemini on lesson: one retry, then `minimalValidLesson`; the controller's 502 branch for AI errors is effectively unreachable because `aiService.generateLesson` swallows errors, so the user sees a generic placeholder lesson, and it is saved with `isGenerated: true`, so it is never regenerated. That is the worst hidden failure: a fallback persisted as if real. YouTube: 5s axios timeout per call, then a hardcoded fallback video ID, which is unrelated for non-JS topics. Resend: `sendEmail` returns `{ ok: false }`; registration still returns 201 and (outside production) exposes the raw token; in production the user may never get the email except by clicking resend. MongoDB: startup failure exits the process; mid-flight errors become 400/500 via `sendSafeError`, though the global `uncaughtException` handler only logs.

Improvements: don't persist fallback lessons as generated (or mark `source: 'fallback'` and offer a "regenerate" button), a visible error state for AI failure, circuit breakers and timeouts on Gemini calls, and fail-fast on uncaught exceptions with a process manager restart. I'd validate by fault-injection tests with mocked providers.

### Likely Follow-Up

"Is silent fallback ever the right call?"

### Strong Follow-Up Direction

Yes for availability, but only if it's observable and recoverable: tag it, count it, and let the user retry.

### Red Flags to Avoid

Calling the fallbacks "graceful" without admitting they hide failures. Claiming a timeout exists on Gemini calls (none is set).

---

## 14. Question

How would you improve performance and cost around the YouTube integration and the course list?

### What the Interviewer Is Testing

Spotting concrete waste and quantifying without inventing numbers.

### Strong Answer

`VideoBlock` calls `/api/youtube` on every lesson mount; `youtubeService` can run up to four sequential searches plus an ultimate fallback, each a `search.list` call. The Course schema already has `lesson.videoId` but nothing writes it, so revisits repeat the work and consume quota. The fix is to pass module and lesson indices (or lesson id) to the endpoint, persist the chosen `videoId`, and read it first. Also resolve the video during lesson generation or lazily once.

For the list: `getCourses` returns full documents; `Sidebar` needs only `_id` and `title`, `RecentCourses` needs title, description, `completedLessons` and lesson counts. Project fields or add a summary endpoint; also add pagination controls in the sidebar since it silently shows only the first 20. The search `q` is an unescaped regex over title/description, so escape it, or use a text index. Measure first: average course document size, YouTube units used per day versus the default quota (I'm relying on public documentation for per-call cost, not repo data), and endpoint p95.

### Likely Follow-Up

"How would you handle video quality/relevance regressions?"

### Strong Follow-Up Direction

Log the chosen query tier and score, sample for human review, and allow user "wrong video" feedback that triggers re-selection with the rejected ID excluded.

### Red Flags to Avoid

Quoting quota numbers as measured facts. Proposing caching layers before fixing the missing write-back.

---

## 15. Question

What are the security weaknesses specific to an app that sends user text into an LLM and returns generated content to browsers?

### What the Interviewer Is Testing

Prompt injection, output handling, abuse, and general web security.

### Strong Answer

Inputs: `topic` is interpolated into prompts; it is limited to 3–100 printable ASCII characters, which narrows injection but doesn't remove it. There is no system/user separation, no output moderation, and no allowlist. The consequence is bounded because the model has no tools, no data access, and output is JSON rendered as React text, so the main risks are off-topic or unsafe content and wasted cost, not data exfiltration. Output rendering: content is displayed through React elements, which escape HTML; code goes through Prism. The `iframe` source is built from a server-returned video ID, so I'd still validate it against an 11-char pattern.

Other observed issues: wildcard `cors()`, no `helmet`, no rate limits on auth routes, unescaped regex in course search (ReDoS), unvalidated `sort` field, and the stale `/api/debug` route. Cost abuse is limited by `generateLimiter` (10/hour/user) but an attacker can create many accounts, and verification emails are rate-limited only per user. I would add separate instruction and user-content sections in prompts, a basic moderation pass, restricted CORS, `helmet`, per-IP auth limits, and a daily spend cap.

### Likely Follow-Up

"Could a malicious topic make Gemini output a script that executes?"

### Strong Follow-Up Direction

Not via React text rendering; it would require `dangerouslySetInnerHTML` or an unescaped sink, which I'd confirm via a grep and tests. The more realistic harm is misleading or harmful educational content.

### Red Flags to Avoid

"Prompt injection isn't relevant because there are no tools." Claiming the app has been security tested.

---

## 16. Question

Describe your testing strategy honestly. What do the existing tests actually prove?

### What the Interviewer Is Testing

Candor about quality gates and test design.

### Strong Answer

There are two Node `assert` scripts. `auth.test.js` has 62 checks: token and hashing helpers, plus simulated login/reset/resend functions that re-implement the logic inside the test, and regex "source checks" against the controller text. Those prove the intended rules and catch accidental removal of key lines, but they don't execute the real handlers. When I ran it locally, 61 passed and one failed (the `git ls-files` check, which failed in my sandboxed environment); also its `.env` check would fail on a clean CI runner. `courseController.test.js` stubs the AI service and `Course.create` and does call the real `generateCourse`; the validation cases pass, but the process doesn't exit because the controller's cleanup `setInterval` isn't `unref`'d, and failures are logged not thrown, so it would not fail a build.

CI (`ci.yml`) builds the client and runs `node -c` syntax checks on four server files; it doesn't run `npm test` or the client's lint, which currently reports 11 errors and 2 warnings when I ran it. README mentions Jest and Supertest, which aren't present. My plan: real HTTP tests with Supertest and an in-memory MongoDB with mocked Gemini/YouTube/Resend, covering ownership, locks and rate limits; pure unit tests for normalization and scoring; a few Playwright smoke tests; and CI that fails on test or lint failure.

### Likely Follow-Up

"How would you test AI output quality in CI?"

### Strong Follow-Up Direction

Don't call the live model in CI. Use recorded fixtures for parser and validator tests, and run a separate scheduled eval job against a golden topic set.

### Red Flags to Avoid

Saying "tests pass" without qualification. Claiming Jest/Supertest/E2E coverage.

---

## 17. Question

How is this built and deployed, and what's missing for a repeatable, safe release process?

### What the Interviewer Is Testing

Operational maturity and knowing what is evidence versus assumption.

### Strong Answer

Evidence in the repo: separate `client` and `server` packages, Vite build, `node server.js` start, a GitHub Actions workflow on pushes and PRs to main/master, and a README stating Vercel for the frontend and Render for the backend with live URLs. Not in the repo: Dockerfile, `vercel.json`, `render.yaml`, IaC, migrations, backup policy, or monitoring. So I can say what the README claims but cannot prove how production is configured; I'd ask the owner to confirm environment settings, the Resend domain status, and Atlas backups.

Config handling is reasonable: all secrets come from environment variables, `.env` is git-ignored, and the server throws at startup if `JWT_SECRET` or `GEMINI_API_KEY` is missing, while logging booleans, not values. Gaps: README lists `VITE_API_BASE_URL` but the code reads `VITE_API_URL`; `/health` endpoint doesn't exist; no rollback story; schema changes (e.g., defaulting `isEmailVerified` true for legacy users) were handled in-schema, not by a migration. I'd add CI test and lint gates, a health endpoint, preview environments, and documented rollback via the platform's previous-deploy feature.

### Likely Follow-Up

"How would you do a zero-downtime schema change here?"

### Strong Follow-Up Direction

Additive changes with defaults (as done for `isEmailVerified`), backfill script, deploy readers before writers; for the lesson/progress split, dual-write then cut over.

### Red Flags to Avoid

Claiming containerization, autoscaling, or backups. Presenting README deployment claims as verified.

---

## 18. Question

How would you debug a report that "my lesson is stuck loading" given the current observability?

### What the Interviewer Is Testing

Debugging method and awareness of observability gaps.

### Strong Answer

Current signals are unstructured `console.log` lines with useful `[TIMING]` and `[AI REQUEST]` markers, but no request IDs, user or course correlation, metrics or alerts. I'd reproduce with the specific course and lesson indices, then reason through the path: client polls on 202 every 3s with no max attempts, so a lock that never clears (it expires after 60s via cleanup interval) or a hung Gemini call would keep the spinner going. There is no timeout on `model.generateContent`, so a hung upstream call holds the lock until TTL, then another request retries. Also check the rate limit: the 429 path in `LessonPage` just shows a generic error. And `inFlightRef` is reset in `finally` while a poll is pending, which can allow overlapping fetches.

Improvements: request IDs and structured logs (Pino) with user, course, lesson and duration; a timeout and abort on AI calls; a max-poll count with a clear error UI; counters for 202 collisions, fallback lessons and 429s; and an error tracker like Sentry on client and server. Validate by deliberately delaying the mock provider and watching the dashboards.

### Likely Follow-Up

"What would you alert on?"

### Strong Follow-Up Direction

5xx rate, p95 of generate endpoints, fallback-lesson ratio, YouTube fallback ratio, and email failure rate, each with thresholds set from a baseline, not guesses.

### Red Flags to Avoid

Claiming monitoring exists. Proposing a full observability stack before basic request IDs.

---

## 19. Question

What technical debt would you pay first, and what would you redesign with more time?

### What the Interviewer Is Testing

Prioritization and the ability to separate cheap fixes from structural redesign.

### Strong Answer

Ordered by risk-to-effort: (1) owner filter in `getYoutubeVideo`, regex escaping, CORS allowlist, remove `/api/debug`; (2) persist `lesson.videoId` and slim the list query; (3) make tests and lint real gates, including the `unref` fix and client lint errors; (4) stop persisting fallback lessons as generated and set `Course.source`; (5) fix the `generationConfig` placement and adopt structured output; (6) remove dead code and dependencies (`openai`, `courseService.js`, unused PDF libraries, `scratch/`, `testAI.js` which imports an uninstalled package); (7) align README to the code.

Redesign: pull generation into an async job with persisted status (`pending/ready/failed`) instead of in-request waits and in-memory locks; separate `Lesson` content and per-user `Progress` collections; short-lived tokens with refresh cookies; and a small validation layer (zod) with a consistent error envelope. The trade-off is added infrastructure (Redis, a worker), which I'd only take on when scaling or reliability data justify it. I'd prove each step with before/after metrics: quota usage, payload size, fallback rate, and CI pass rate.

### Likely Follow-Up

"If you had only a day?"

### Strong Follow-Up Direction

Do items 1 and 2 plus the test exit fix; they are low risk, high value, and individually verifiable.

### Red Flags to Avoid

A rewrite proposal with no sequencing. Treating all debt as equal.

---

## 20. Question

How should this evolve over the next six months, and how would you know it's working?

### What the Interviewer Is Testing

Product-engineering judgment, roadmap sequencing and metric design without invented data.

### Strong Answer

Phase 1 (weeks): security and cost fixes from Question 19, plus CI gates. Phase 2 (1–2 months): integration tests, structured logging, auth hardening (rate limits, `tokenVersion`, account and course deletion), structured Gemini output and topic-neutral fallbacks. Phase 3 (3–6 months): Redis locks and rate limits, a background generation worker with status polling, optional pre-generation of the next lesson, split content/progress collections, and then, only if usage supports it, shared or public courses to reuse content and cut AI cost.

Success measures, none currently instrumented: outline-to-first-lesson conversion, lesson open and completion rates, quiz attempt and best-score distribution, percent of courses with `source: 'ai'`, fallback-lesson rate, p50/p95 of generate endpoints, Gemini tokens and YouTube units per active user, 5xx rate, and email delivery failures. I would not set targets until I have a baseline. Risks to watch: provider cost and quota changes, content quality complaints, and lock-in to the 4×4 shape. I'd reassess priorities after each phase using those metrics rather than the calendar.

### Likely Follow-Up

"What would you stop doing or not build?"

### Strong Follow-Up Direction

Avoid building public sharing, payments, or a native app until retention data shows learners complete courses; avoid premature microservices.

### Red Flags to Avoid

Promising features as committed. Quoting current metrics or user counts. A roadmap without measurement.
