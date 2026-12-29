# Three-Minute Project Introduction

## Why

Self-directed learners—especially people preparing for technical interviews or picking up a new skill—usually run into the same problem: learning resources are fragmented. You bounce between blog posts, long documentation, and random YouTube videos, or you ask a general AI chatbot questions and end up with a wall of text that has no syllabus, no progress tracking, and no way to test whether you actually understood the material. I built **Text-to-Learn** to turn a single topic prompt into a structured, interactive course with clear milestones, curated videos, and quizzes in one place.

## What

When a user signs in—either with a verified email/password account or Google Sign-In—they enter any topic on the home screen, like "Rust concurrency" or "Italian cooking." Within a few seconds, the app creates a structured five-module curriculum: four core modules with four lessons each, plus a fifth Final Assessment module split into Beginner, Intermediate, and Advanced tests.

From there, the learner gets an interactive visual roadmap where they can track progress, export the roadmap as a PNG, or click into any lesson. Inside a lesson, they see learning objectives, short bite-sized explanations, styled callout cards like interview tips and common mistakes, syntax-highlighted code for technical topics, a matched YouTube tutorial, and a five-question quiz whose best score is saved to their profile. They can also export any lesson as a printable PDF.

## How

Under the hood, it's a React and Vite single-page app backed by an Express API, MongoDB via Mongoose, Google Gemini (`gemini-2.5-flash`), YouTube Data API v3, and Resend for transactional emails.

The most important architectural decision I made was **two-phase lazy generation**. Generating all nineteen lessons upfront in one request would be slow, risk hitting token limits, and waste AI quota on lessons a learner never opens. Instead, the initial request generates only the course skeleton—guided by deterministic domain templates in the backend so the structure is predictable—and individual lessons are generated on demand the first time you open them, then persisted in MongoDB. To handle double-clicks or React StrictMode re-renders without Redis, I added an in-memory generation lock that returns HTTP `202` while the client polls, and a `p-queue` with concurrency two to smooth out Gemini bursts. The main trade-off is that opening an ungenerated lesson introduces a brief loading wait, and the in-memory lock only holds for a single server instance.




In my Text-to-Learn application, I use on-demand lesson generation. Instead of generating all the lessons when a course is created, I generate a lesson when the user opens it for the first time and save the generated content in MongoDB. When the user opens it again, I fetch the existing content instead of calling Gemini again.

To prevent duplicate generation caused by multiple clicks or React StrictMode, I use an in-memory generation lock. If another request arrives while the same lesson is being generated, the backend returns HTTP 202, and the frontend polls until the lesson is ready.

I also use PQueue with concurrency set to two, which ensures that only two AI-generation tasks are processed simultaneously while the remaining requests wait in the queue.

The main trade-off is that first-time lesson generation introduces a loading delay, and the in-memory lock works only within a single server instance. If I scale to multiple instances, I would consider using Redis for shared locking.

## What Now

Right now, Text-to-Learn is a working MVP with end-to-end auth, generation, video matching, and quiz tracking. Proactively, the biggest gap I'd fix next is that YouTube video lookups aren't cached onto each lesson yet, and the `/api/youtube` lookup needs an explicit user ownership filter alongside moving `generationMap` locks to Redis before scaling beyond one node. I'd be happy to dive deeper into the two-phase AI pipeline, the MongoDB schema, or how I'd harden this for production.

---


Right now, Text-to-Learn is a working MVP(minimum viable product) with end-to-end auth, generation, video matching, and quiz tracking. Proactively, the biggest gap I'd fix next is 
First, I would cache YouTube video results inside each lesson in MongoDB so that we don't repeatedly call the YouTube API whenever a user opens the same lesson.

Second, I would strengthen authorization by explicitly checking user ownership in the YouTube lookup endpoint, ensuring users can only access resources belonging to them.

Third, I'm currently using in-memory generation locks to prevent duplicate AI generation. However, these locks work only within one server instance. If I scale the backend across multiple instances, I would move these locks to Redis so that all instances share the same locking mechanism.

These improvements would make the application more efficient, secure, and scalable."

## Thirty-Second Version

Text-to-Learn is a full-stack AI learning platform I built using React, Express, MongoDB, and Google Gemini. Instead of giving learners an unstructured chat response, it turns any topic into a persistent five-module course with sixteen lessons, three tiered assessments, matched YouTube tutorials, interactive quizzes, and progress tracking. The key design choice is two-phase lazy generation: course outlines are created immediately using domain templates plus Gemini, while full lesson content is generated on demand and cached in MongoDB. It's currently a working single-instance MVP, and my next priorities are caching video IDs per lesson, tightening route-level ownership checks, and externalizing locks to Redis for multi-instance scale.

---

## Key Points to Remember

* **Problem:** General AI chats give linear text walls with no syllabus, video pairing, quiz checkpoints, or progress state.
* **Core Flow:** Topic -> 4x4 outline + Module 5 (3 tiered assessments) -> lazy on-demand lesson generation -> YouTube match + MCQs.
* **Strongest Decision:** Two-phase lazy generation + deterministic `domainRoadmaps` + post-validation (fast skeleton, zero wasted tokens).
* **Tech Stack:** React 19 + Vite, Express 5 + MongoDB/Mongoose, Gemini 2.5 Flash (`p-queue` concurrency 2), YouTube v3, Resend, Google OAuth + JWT.
* **Auth Hygiene:** 256-bit tokens stored as SHA-256 hashes, single-use expiry, and HTTP `409` blocking silent Google/local account merges.
* **Honest Limitations:** In-memory locks/rate-limits are single-node only; `getYoutubeVideo` lacks `userId` scoping; `lesson.videoId` isn't cached yet; CI only checks builds/syntax.
* **Next Steps:** Fix IDOR on `/api/youtube`, persist `lesson.videoId`, add integration tests in CI, and adopt Gemini `responseSchema` + Redis locks.
