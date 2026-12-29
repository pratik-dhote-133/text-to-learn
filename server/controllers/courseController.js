const Course = require('../models/Course');
const User = require('../models/User');
const GuestDevice = require('../models/GuestDevice');
const aiService = require('../services/aiService');
const youtubeService = require('../services/youtubeService');

// In-memory tracking for active generations
const generationMap = new Map();
const GENERATION_TTL = 60000;
// Periodic cleanup of stale generation locks
setInterval(() => {
  const now = Date.now();
  for (const [key, start] of generationMap.entries()) {
    if (now - start > GENERATION_TTL) {
      generationMap.delete(key);
    }
  }
}, GENERATION_TTL);


const sendSafeError = (res, err, defaultStatus = 400) => {
  console.error("[FATAL ERROR]", err);
  return res.status(err.status || defaultStatus).json({
    success: false,
    error: err.message || "An unexpected error occurred"
  });
};

/**
 * 1. Generate Course Structure ONLY
 */
const generateCourse = async (req, res) => {
  const { topic } = req.body;

  // --- Concurrency lock for this user+topic ---
  const lockKey = `course_${req.user._id}_${topic}`;
  const now = Date.now();
  if (generationMap.has(lockKey)) {
    const start = generationMap.get(lockKey);
    if (now - start < GENERATION_TTL) {
      return res.status(202).json({ status: "generating", message: "Course generation already in progress." });
    }
  }
  generationMap.set(lockKey, now);

  const overallStart = Date.now();
  let guestDeviceSlotReserved = false;
  let guestUserSlotReserved = false;
  try {
    // Basic validation: non-empty after trim
    if (!topic || typeof topic !== 'string' || topic.trim().length < 3) {
      return res.status(400).json({ error: 'Topic must be a non-empty string with at least 3 characters.' });
    }
    const trimmed = topic.trim();
    // Length limit to prevent abuse
    if (trimmed.length > 100) {
      return res.status(400).json({ error: 'Topic is too long; maximum 100 characters allowed.' });
    }
    // Disallow control characters and excessive whitespace
    if (/[^\x20-\x7E]/.test(trimmed)) {
      return res.status(400).json({ error: 'Topic contains invalid characters.' });
    }
    // Additional sanity check: must contain at least one alphanumeric character
    if (!/[a-zA-Z0-9]/.test(trimmed)) {
      return res.status(400).json({ error: 'Topic must contain alphanumeric characters.' });
    }
    // Preserve original topic for downstream processing (including punctuation)
    req.body.topic = trimmed;

    // Atomic concurrency-safe 2-course limit per device (with legacy per-user fallback)
    if (req.user.authProvider === 'guest') {
      if (req.user.guestDeviceHash) {
        const updatedDevice = await GuestDevice.findOneAndUpdate(
          { deviceHash: req.user.guestDeviceHash, coursesGenerated: { $lt: 2 } },
          { $inc: { coursesGenerated: 1 }, $set: { lastSeenAt: new Date() } },
          { new: true }
        );
        if (!updatedDevice) {
          return res.status(403).json({
            error: 'Guest users can generate a maximum of 2 courses per device. Please sign up for a free account to continue.',
            guestLimitReached: true,
          });
        }
        guestDeviceSlotReserved = true;
        await User.updateOne(
          { _id: req.user._id },
          { $set: { guestCoursesGenerated: updatedDevice.coursesGenerated } }
        ).catch((syncErr) => console.error('[GUEST QUOTA SYNC ERROR]', syncErr));
      } else {
        const updatedGuest = await User.findOneAndUpdate(
          { _id: req.user._id, authProvider: 'guest', guestCoursesGenerated: { $lt: 2 } },
          { $inc: { guestCoursesGenerated: 1 } },
          { new: true }
        );
        if (!updatedGuest) {
          return res.status(403).json({
            error: 'Guest users can generate a maximum of 2 courses. Please sign up for a free account to continue.',
            guestLimitReached: true,
          });
        }
        guestUserSlotReserved = true;
      }
    }

    console.log('[COURSE GENERATION START]', trimmed);
    const aiStart = Date.now();
    // Use the validated and trimmed topic
    let structure = await aiService.generateCourseStructure(trimmed);
    const aiDuration = Date.now() - aiStart;
    console.log('[AI RAW STRUCTURE]', structure);
    console.log('[TIMING] AI generation ms:', aiDuration);

    // 🔥 STRICT SAFETY
    const safeStructure = {
      title: structure.title || `${topic} Course`,
      description: structure.description || `Learn ${topic} step by step`,
      modules: Array.isArray(structure.modules) ? structure.modules : []
    };

    const cleanModules = safeStructure.modules.map((m, i) => ({
      title: m.title || `${topic} Module ${i + 1}`,
      lessons: (Array.isArray(m.lessons) ? m.lessons : []).map((l, j) => ({
        title: l.title || `${topic} Lesson ${i + 1}.${j + 1}`,
        isGenerated: false
      }))
    }));

    let isFixed = false;
    
    if (!safeStructure.title || safeStructure.title.trim() === '') {
      safeStructure.title = `${topic} Masterclass`;
      isFixed = true;
    }
    if (!safeStructure.description || safeStructure.description.trim() === '') {
      safeStructure.description = `A professional, structured course on ${topic}. Learn core concepts, practical applications, and advanced skills through targeted lessons and examples.`;
      isFixed = true;
    }

    // Ensure exactly 4 regular modules
    if (cleanModules.length < 4) {
      while (cleanModules.length < 4) {
        cleanModules.push({ title: `${topic} Module ${cleanModules.length + 1}`, lessons: [] });
      }
      isFixed = true;
    } else if (cleanModules.length > 4) {
      cleanModules.splice(4);
      isFixed = true;
    }

    for (let i = 0; i < cleanModules.length; i++) {
      const mod = cleanModules[i];
      if (!Array.isArray(mod.lessons)) mod.lessons = [];
      if (mod.lessons.length < 4) {
        while (mod.lessons.length < 4) {
          mod.lessons.push({ title: `${topic} Lesson ${i + 1}.${mod.lessons.length + 1}`, isGenerated: false });
        }
        isFixed = true;
      } else if (mod.lessons.length > 4) {
        mod.lessons.splice(4);
        isFixed = true;
      }
    }

    // Append Final Assessment Module
    cleanModules.push({
      title: "Module 5: Final Assessment",
      lessons: [
        { title: "Beginner Assessment", isGenerated: false },
        { title: "Intermediate Assessment", isGenerated: false },
        { title: "Advanced Assessment", isGenerated: false }
      ]
    });

    if (isFixed) {
      console.log("[VALIDATION FIXED] Course structure auto-corrected to 4x4");
    }

    const dbStart = Date.now();
    const course = await Course.create({
      title: safeStructure.title,
      description: safeStructure.description,
      topic: topic,
      userId: req.user._id,
      modules: cleanModules
    });
    const dbDuration = Date.now() - dbStart;
    console.log('[COURSE CREATED SUCCESSFULLY]');
    console.log('[TIMING] DB save ms:', dbDuration);

    const totalDuration = Date.now() - overallStart;
    console.log('[TIMING] Total generateCourse ms:', totalDuration);

    return res.status(201).json(course);

  } catch (err) {
    if (guestDeviceSlotReserved) {
      const rolledBack = await GuestDevice.findOneAndUpdate(
        { deviceHash: req.user.guestDeviceHash, coursesGenerated: { $gt: 0 } },
        { $inc: { coursesGenerated: -1 } },
        { new: true }
      ).catch((rollbackErr) => {
        console.error('[GUEST DEVICE QUOTA ROLLBACK ERROR]', rollbackErr);
        return null;
      });
      if (rolledBack) {
        await User.updateOne(
          { _id: req.user._id },
          { $set: { guestCoursesGenerated: rolledBack.coursesGenerated } }
        ).catch((syncErr) => console.error('[GUEST QUOTA SYNC ERROR]', syncErr));
      }
    } else if (guestUserSlotReserved) {
      await User.updateOne(
        { _id: req.user._id, authProvider: 'guest', guestCoursesGenerated: { $gt: 0 } },
        { $inc: { guestCoursesGenerated: -1 } }
      ).catch((rollbackErr) => console.error('[GUEST QUOTA ROLLBACK ERROR]', rollbackErr));
    }
    return sendSafeError(res, err);
  } finally {
    // Release lock regardless of outcome
    generationMap.delete(lockKey);
  }
};

/**
 * 2. Generate Lesson Content ON-DEMAND
 */
const generateLessonContent = async (req, res) => {
  const { id, moduleIndex, lessonIndex } = req.params;
  const genKey = `lesson_${id}_${moduleIndex}_${lessonIndex}`;
  const now = Date.now();

  try {
    const course = await Course.findOne({ _id: id, userId: req.user._id });
    if (!course) return res.status(404).json({ error: 'Course not found' });

    const modIdx = parseInt(moduleIndex);
    const lesIdx = parseInt(lessonIndex);

    if (isNaN(modIdx) || modIdx < 0 || modIdx >= course.modules.length ||
      isNaN(lesIdx) || lesIdx < 0 || lesIdx >= course.modules[modIdx].lessons.length) {
      return res.status(400).json({ error: 'Invalid module or lesson index' });
    }

    const lesson = course.modules[modIdx].lessons[lesIdx];

    // Check if already generated
    if (lesson.isGenerated) {
      return res.json(course);
    }

    // Concurrency protection
    if (generationMap.has(genKey)) {
      const startTime = generationMap.get(genKey);
      if (now - startTime < GENERATION_TTL) {
        return res.status(202).json({ status: "generating", message: "Lesson is being generated." });
      }
    }

    generationMap.set(genKey, now);

    try {
      const lessonData = await aiService.generateLesson(course.title, course.modules[modIdx].title, lesson.title);

      // Update DB
      const updatePath = `modules.${modIdx}.lessons.${lesIdx}`;
      const updatedCourse = await Course.findOneAndUpdate(
        { _id: id, userId: req.user._id },
        {
          $set: {
            [`${updatePath}.objectives`]: lessonData.objectives,
            [`${updatePath}.content`]: lessonData.content,
            [`${updatePath}.isGenerated`]: true
          }
        },
        { new: true }
      );

      return res.json(updatedCourse);
    } finally {
      generationMap.delete(genKey);
    }
  } catch (err) {
    // Distinguish AI provider errors (network, timeout, rate limit)
    const isAIError = err && err.message && /AI|API|timeout|rate limit/i.test(err.message);
    if (isAIError) {
      return res.status(502).json({ success: false, error: 'AI service unavailable' });
    }
    return sendSafeError(res, err);
  }
};

/**
 * 3. YouTube Search Proxy
 */
const getYoutubeVideo = async (req, res) => {
  const { query, courseId } = req.query;
  if (!query) return res.status(400).json({ error: "Query is required" });

  try {
    let usedVideoIds = [];
    let course = null;
    if (courseId && courseId !== "undefined") {
      course = await Course.findOne({ _id: courseId, userId: req.user._id });
      if (!course) {
        return res.status(404).json({ error: 'Course not found' });
      }
      if (course.usedVideoIds) {
        usedVideoIds = course.usedVideoIds;
      }
    }

    const videoData = await youtubeService.searchYouTubeVideo(course?.title || '', query, usedVideoIds);

    if (videoData && videoData.videoId && course) {
      if (!course.usedVideoIds) course.usedVideoIds = [];
      if (!course.usedVideoIds.includes(videoData.videoId)) {
        course.usedVideoIds.push(videoData.videoId);
        await course.save();
      }
    }

    if (videoData && videoData.videoId) {
      return res.json({ 
        videoId: videoData.videoId, 
        title: videoData.title || '', 
        thumbnail: videoData.thumbnail || '' 
      });
    } else if (typeof videoData === 'string') {
      return res.json({ videoId: videoData, title: "Tutorial", thumbnail: "" });
    }

    return res.json({ videoId: "PkZNo7MFNFg", title: "Fallback Tutorial", thumbnail: "" });
  } catch (err) {
    console.error("[YOUTUBE FATAL]", err);
    return res.json({ videoId: "PkZNo7MFNFg", title: "Fallback Tutorial", thumbnail: "" });
  }
};

const getCourses = async (req, res) => {
  try {
    const { q, sort = '-createdAt', page = '1', limit = '20' } = req.query;
    const pageNum = parseInt(page, 10) || 1;
    const limitNum = Math.min(parseInt(limit, 10) || 20, 100);
    const skip = (pageNum - 1) * limitNum;

    const filter = { userId: req.user._id };
    if (q) {
      const regex = new RegExp(q, 'i');
      filter.$or = [{ title: regex }, { description: regex }];
    }

    const sortFields = {};
    const parts = sort.split(',');
    parts.forEach((part) => {
      const direction = part.startsWith('-') ? -1 : 1;
      const field = part.replace(/^[-+]/, '');
      sortFields[field] = direction;
    });

    const courses = await Course.find(filter)
      .sort(sortFields)
      .skip(skip)
      .limit(limitNum)
      .select('-__v');
    const total = await Course.countDocuments(filter);
    let guestCoursesGenerated;
    if (req.user.authProvider === 'guest') {
      if (req.user.guestDeviceHash) {
        const device = await GuestDevice.findOne({ deviceHash: req.user.guestDeviceHash }).select('coursesGenerated');
        guestCoursesGenerated = device ? device.coursesGenerated : (req.user.guestCoursesGenerated || 0);
      } else {
        guestCoursesGenerated = req.user.guestCoursesGenerated || 0;
      }
    }
    res.json({
      total,
      page: pageNum,
      limit: limitNum,
      courses,
      ...(guestCoursesGenerated !== undefined ? { guestCoursesGenerated } : {}),
    });
  } catch (err) {
    if (guestDeviceSlotReserved) {
      const rolledBack = await GuestDevice.findOneAndUpdate(
        { deviceHash: req.user.guestDeviceHash, coursesGenerated: { $gt: 0 } },
        { $inc: { coursesGenerated: -1 } },
        { new: true }
      ).catch((rollbackErr) => {
        console.error('[GUEST DEVICE QUOTA ROLLBACK ERROR]', rollbackErr);
        return null;
      });
      if (rolledBack) {
        await User.updateOne(
          { _id: req.user._id },
          { $set: { guestCoursesGenerated: rolledBack.coursesGenerated } }
        ).catch((syncErr) => console.error('[GUEST QUOTA SYNC ERROR]', syncErr));
      }
    } else if (guestUserSlotReserved) {
      await User.updateOne(
        { _id: req.user._id, authProvider: 'guest', guestCoursesGenerated: { $gt: 0 } },
        { $inc: { guestCoursesGenerated: -1 } }
      ).catch((rollbackErr) => console.error('[GUEST QUOTA ROLLBACK ERROR]', rollbackErr));
    }
    return sendSafeError(res, err);
  }
};

const getCourseDetails = async (req, res) => {
  try {
    const course = await Course.findOne({ _id: req.params.id, userId: req.user._id }).select('-__v');
    if (!course) return res.status(404).json({ error: 'Course not found' });
    return res.json(course);
  } catch (err) {
    if (guestDeviceSlotReserved) {
      const rolledBack = await GuestDevice.findOneAndUpdate(
        { deviceHash: req.user.guestDeviceHash, coursesGenerated: { $gt: 0 } },
        { $inc: { coursesGenerated: -1 } },
        { new: true }
      ).catch((rollbackErr) => {
        console.error('[GUEST DEVICE QUOTA ROLLBACK ERROR]', rollbackErr);
        return null;
      });
      if (rolledBack) {
        await User.updateOne(
          { _id: req.user._id },
          { $set: { guestCoursesGenerated: rolledBack.coursesGenerated } }
        ).catch((syncErr) => console.error('[GUEST QUOTA SYNC ERROR]', syncErr));
      }
    } else if (guestUserSlotReserved) {
      await User.updateOne(
        { _id: req.user._id, authProvider: 'guest', guestCoursesGenerated: { $gt: 0 } },
        { $inc: { guestCoursesGenerated: -1 } }
      ).catch((rollbackErr) => console.error('[GUEST QUOTA ROLLBACK ERROR]', rollbackErr));
    }
    return sendSafeError(res, err);
  }
};

const markLessonComplete = async (req, res) => {
  try {
    const { id } = req.params;
    const { moduleIndex, lessonIndex } = req.body;

    if (moduleIndex === undefined || lessonIndex === undefined) {
      return res.status(400).json({ error: "moduleIndex and lessonIndex required" });
    }

    const course = await Course.findOne({ _id: id, userId: req.user._id });
    if (!course) return res.status(404).json({ error: "Course not found" });

    const lessonKey = `${moduleIndex}_${lessonIndex}`;
    
    if (!course.completedLessons) {
      course.completedLessons = [];
    }
    
    // Toggle: if already completed, remove it; otherwise add it
    const idx = course.completedLessons.indexOf(lessonKey);
    if (idx !== -1) {
      course.completedLessons.splice(idx, 1);
    } else {
      course.completedLessons.push(lessonKey);
    }
    await course.save();

    return res.json({ success: true, completedLessons: course.completedLessons });
  } catch (err) {
    if (guestDeviceSlotReserved) {
      const rolledBack = await GuestDevice.findOneAndUpdate(
        { deviceHash: req.user.guestDeviceHash, coursesGenerated: { $gt: 0 } },
        { $inc: { coursesGenerated: -1 } },
        { new: true }
      ).catch((rollbackErr) => {
        console.error('[GUEST DEVICE QUOTA ROLLBACK ERROR]', rollbackErr);
        return null;
      });
      if (rolledBack) {
        await User.updateOne(
          { _id: req.user._id },
          { $set: { guestCoursesGenerated: rolledBack.coursesGenerated } }
        ).catch((syncErr) => console.error('[GUEST QUOTA SYNC ERROR]', syncErr));
      }
    } else if (guestUserSlotReserved) {
      await User.updateOne(
        { _id: req.user._id, authProvider: 'guest', guestCoursesGenerated: { $gt: 0 } },
        { $inc: { guestCoursesGenerated: -1 } }
      ).catch((rollbackErr) => console.error('[GUEST QUOTA ROLLBACK ERROR]', rollbackErr));
    }
    return sendSafeError(res, err);
  }
};

const submitQuizScore = async (req, res) => {
  try {
    const { id } = req.params;
    const { moduleIndex, lessonIndex, score, totalQuestions } = req.body;

    if (moduleIndex === undefined || lessonIndex === undefined || score === undefined || totalQuestions === undefined) {
      return res.status(400).json({ error: "Missing required quiz fields" });
    }

    const course = await Course.findOne({ _id: id, userId: req.user._id });
    if (!course) return res.status(404).json({ error: "Course not found" });

    const lessonKey = `${moduleIndex}_${lessonIndex}`;
    
    // Using Mongoose Map
    let quizData = course.quizScores.get(lessonKey);
    if (!quizData) {
      quizData = { score, attempts: 1, totalQuestions };
    } else {
      quizData.attempts += 1;
      if (score > quizData.score) {
        quizData.score = score;
      }
    }
    course.quizScores.set(lessonKey, quizData);
    await course.save();

    return res.json({ success: true, quizScores: course.quizScores });
  } catch (err) {
    if (guestDeviceSlotReserved) {
      const rolledBack = await GuestDevice.findOneAndUpdate(
        { deviceHash: req.user.guestDeviceHash, coursesGenerated: { $gt: 0 } },
        { $inc: { coursesGenerated: -1 } },
        { new: true }
      ).catch((rollbackErr) => {
        console.error('[GUEST DEVICE QUOTA ROLLBACK ERROR]', rollbackErr);
        return null;
      });
      if (rolledBack) {
        await User.updateOne(
          { _id: req.user._id },
          { $set: { guestCoursesGenerated: rolledBack.coursesGenerated } }
        ).catch((syncErr) => console.error('[GUEST QUOTA SYNC ERROR]', syncErr));
      }
    } else if (guestUserSlotReserved) {
      await User.updateOne(
        { _id: req.user._id, authProvider: 'guest', guestCoursesGenerated: { $gt: 0 } },
        { $inc: { guestCoursesGenerated: -1 } }
      ).catch((rollbackErr) => console.error('[GUEST QUOTA ROLLBACK ERROR]', rollbackErr));
    }
    return sendSafeError(res, err);
  }
};

module.exports = {
  generateCourse,
  generateLessonContent,
  getYoutubeVideo,
  getCourses,
  getCourseDetails,
  markLessonComplete,
  submitQuizScore
};