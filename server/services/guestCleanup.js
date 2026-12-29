const User = require('../models/User');
const Course = require('../models/Course');

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

/**
 * Deletes expired guest users and all courses owned by them.
 * Courses are deleted before users so no orphaned course documents remain.
 */
async function cleanupExpiredGuests() {
  try {
    const expiredGuests = await User.find({
      authProvider: 'guest',
      guestExpiresAt: { $lte: new Date() },
    }).select('_id');

    if (expiredGuests.length === 0) {
      return { deletedUsers: 0, deletedCourses: 0 };
    }

    const expiredIds = expiredGuests.map((u) => u._id);
    const courseResult = await Course.deleteMany({ userId: { $in: expiredIds } });
    const userResult = await User.deleteMany({ _id: { $in: expiredIds } });

    console.log(
      `[CLEANUP] Removed ${userResult.deletedCount} expired guest user(s) and ${courseResult.deletedCount} course(s)`
    );

    return {
      deletedUsers: userResult.deletedCount || 0,
      deletedCourses: courseResult.deletedCount || 0,
    };
  } catch (err) {
    console.error('[CLEANUP] Failed to clean up expired guests:', err.message);
    return { deletedUsers: 0, deletedCourses: 0 };
  }
}

function startGuestCleanup() {
  const startupTimer = setTimeout(() => {
    cleanupExpiredGuests();
  }, 10000);
  if (typeof startupTimer.unref === 'function') startupTimer.unref();

  const intervalTimer = setInterval(() => {
    cleanupExpiredGuests();
  }, CLEANUP_INTERVAL_MS);
  if (typeof intervalTimer.unref === 'function') intervalTimer.unref();
}

module.exports = {
  cleanupExpiredGuests,
  startGuestCleanup,
};
