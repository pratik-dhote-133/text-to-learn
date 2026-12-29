require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const express = require('express');
const cors = require('cors');

// Startup diagnostics – booleans only, no secrets printed
const hasJwt = !!process.env.JWT_SECRET;
const hasResend = !!process.env.RESEND_API_KEY;
const hasEmailFrom = !!process.env.EMAIL_FROM;
const hasGoogleClient = !!process.env.GOOGLE_CLIENT_ID;
console.log('[ENV] Diagnostics:', {
  JWT_SECRET: hasJwt,
  RESEND_API_KEY: hasResend,
  EMAIL_FROM: hasEmailFrom,
  GOOGLE_CLIENT_ID: hasGoogleClient,
});
if (!hasJwt) {
  throw new Error('Missing JWT_SECRET environment variable');
}
if (!hasResend) {
  console.warn('[ENV] RESEND_API_KEY missing – email service will be disabled');
}
if (!hasEmailFrom) {
  console.warn('[ENV] EMAIL_FROM missing – email "from" address not set');
}
if (!hasGoogleClient) {
  console.warn('[ENV] GOOGLE_CLIENT_ID missing – Google auth will fail');
}

if (!process.env.GEMINI_API_KEY) {
  throw new Error("Missing GEMINI_API_KEY");
}
const connectDB = require("./config/db");
const { startGuestCleanup } = require("./services/guestCleanup");

const authRoutes = require("./routes/authRoutes");
const courseRoutes = require("./routes/courseRoutes");
const debugRoutes = require("./routes/debugRoutes");

const app = express();
app.set('trust proxy', 1);

connectDB();
startGuestCleanup();

const allowedOrigins = [
  process.env.FRONTEND_URL ? process.env.FRONTEND_URL.replace(/\/$/, '') : null,
  'http://localhost:5173',
].filter(Boolean);

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  credentials: true,
}));
app.use(express.json());

app.get("/", (req, res) => {
    res.send("Server is running");
});

app.use("/api/auth", authRoutes);
app.use("/api/courses", courseRoutes);
app.use("/api/debug", debugRoutes);

const { getYoutubeVideo } = require('./controllers/courseController');
const { protect } = require('./middleware/authMiddleware');
app.get("/api/youtube", protect, getYoutubeVideo);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});

// GLOBAL CRASH PROTECTION
process.on("uncaughtException", (err) => {
    console.error("[FATAL] Uncaught Exception:", err);
});

process.on("unhandledRejection", (reason, promise) => {
    console.error("[FATAL] Unhandled Rejection at:", promise, "reason:", reason);
});