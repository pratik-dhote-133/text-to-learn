'use strict';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_for_guest_suite';

const assert = require('assert');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const User = require('../models/User');
const GuestDevice = require('../models/GuestDevice');
const Course = require('../models/Course');
const aiService = require('../services/aiService');
const youtubeService = require('../services/youtubeService');
const authController = require('../controllers/authController');
const courseController = require('../controllers/courseController');
const { protect } = require('../middleware/authMiddleware');
const { guestAuthLimiter } = require('../middleware/rateLimiter');
const { cleanupExpiredGuests } = require('../services/guestCleanup');

let passed = 0;
let failed = 0;

async function test(label, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅  ${label}`);
  } catch (err) {
    failed++;
    console.error(`  ❌  ${label}\n      → ${err.message}`);
  }
}

function createRes() {
  const res = {
    statusCode: 200,
    body: null,
    cookies: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    cookie(name, val, opts) {
      this.cookies[name] = { val, opts };
      return this;
    },
    json(obj) {
      this.body = obj;
      return this;
    },
  };
  return res;
}

function stub(obj, method, impl) {
  const orig = obj[method];
  obj[method] = impl;
  return () => { obj[method] = orig; };
}

(async () => {
  console.log('\nText-to-Learn · Guest Device Quota & Ownership Test Suite\n');

  const users = new Map();
  const guestDevices = new Map();
  const courses = new Map();
  let seq = 1;

  const restores = [];
  restores.push(stub(User, 'create', async (doc) => {
    const id = `user_${seq++}`;
    const record = { _id: id, id, ...doc };
    users.set(id, record);
    return record;
  }));

  restores.push(stub(User, 'findById', (id) => ({
    select: async () => users.get(id) || null,
  })));

  restores.push(stub(User, 'findOne', async (query) => {
    for (const u of users.values()) {
      if (query.email && u.email !== query.email) continue;
      if (query.emailVerifyToken && u.emailVerifyToken !== query.emailVerifyToken) continue;
      if (query.passwordResetToken && u.passwordResetToken !== query.passwordResetToken) continue;
      if (query.authProvider && typeof query.authProvider === 'string' && u.authProvider !== query.authProvider) continue;
      if (query.authProvider && query.authProvider.$ne && u.authProvider === query.authProvider.$ne) continue;
      return u;
    }
    return null;
  }));

  restores.push(stub(User, 'findOneAndUpdate', async (filter, update) => {
    const u = users.get(filter._id);
    if (!u) return null;
    if (filter.authProvider && u.authProvider !== filter.authProvider) return null;
    if (filter.guestCoursesGenerated && filter.guestCoursesGenerated.$lt !== undefined) {
      if (!(u.guestCoursesGenerated < filter.guestCoursesGenerated.$lt)) return null;
    }
    if (update.$inc && typeof update.$inc.guestCoursesGenerated === 'number') {
      u.guestCoursesGenerated += update.$inc.guestCoursesGenerated;
    }
    return u;
  }));

  restores.push(stub(User, 'updateOne', async (filter, update) => {
    const u = users.get(filter._id);
    if (!u) return { modifiedCount: 0 };
    if (filter.guestCoursesGenerated && filter.guestCoursesGenerated.$gt !== undefined) {
      if (!(u.guestCoursesGenerated > filter.guestCoursesGenerated.$gt)) return { modifiedCount: 0 };
    }
    if (update.$inc && typeof update.$inc.guestCoursesGenerated === 'number') {
      u.guestCoursesGenerated += update.$inc.guestCoursesGenerated;
    }
    if (update.$set && typeof update.$set.guestCoursesGenerated === 'number') {
      u.guestCoursesGenerated = update.$set.guestCoursesGenerated;
    }
    return { modifiedCount: 1 };
  }));

  restores.push(stub(User, 'find', (filter) => ({
    select: async () => {
      const out = [];
      for (const u of users.values()) {
        if (filter.authProvider && u.authProvider !== filter.authProvider) continue;
        if (filter.guestExpiresAt && filter.guestExpiresAt.$lte) {
          if (!u.guestExpiresAt || u.guestExpiresAt > filter.guestExpiresAt.$lte) continue;
        }
        out.push(u);
      }
      return out;
    },
  })));

  restores.push(stub(User, 'deleteMany', async (filter) => {
    const ids = (filter._id && filter._id.$in) || [];
    let count = 0;
    for (const id of ids) {
      if (users.delete(id)) count++;
    }
    return { deletedCount: count };
  }));

  // GuestDevice stubs
  restores.push(stub(GuestDevice, 'findOne', (filter) => ({
    select: async () => guestDevices.get(filter.deviceHash) || null,
  })));

  restores.push(stub(GuestDevice, 'findOneAndUpdate', async (filter, update, opts = {}) => {
    let dev = guestDevices.get(filter.deviceHash);
    if (!dev && opts.upsert) {
      dev = {
        _id: `dev_${seq++}`,
        deviceHash: filter.deviceHash,
        coursesGenerated: update.$setOnInsert?.coursesGenerated ?? 0,
        lastSeenAt: new Date(),
      };
      guestDevices.set(filter.deviceHash, dev);
    }
    if (!dev) return null;
    if (filter.coursesGenerated && filter.coursesGenerated.$lt !== undefined) {
      if (!(dev.coursesGenerated < filter.coursesGenerated.$lt)) return null;
    }
    if (filter.coursesGenerated && filter.coursesGenerated.$gt !== undefined) {
      if (!(dev.coursesGenerated > filter.coursesGenerated.$gt)) return null;
    }
    if (update.$inc && typeof update.$inc.coursesGenerated === 'number') {
      dev.coursesGenerated += update.$inc.coursesGenerated;
    }
    if (update.$set && update.$set.lastSeenAt) {
      dev.lastSeenAt = update.$set.lastSeenAt;
    }
    return dev;
  }));

  // Course stubs
  restores.push(stub(Course, 'create', async (doc) => {
    const id = `course_${seq++}`;
    const record = {
      _id: id,
      ...doc,
      usedVideoIds: [],
      completedLessons: [],
      quizScores: new Map(),
      async save() { return this; },
    };
    courses.set(id, record);
    return record;
  }));

  restores.push(stub(Course, 'countDocuments', async (filter) => {
    let count = 0;
    for (const c of courses.values()) {
      if (filter.userId && c.userId !== filter.userId) continue;
      count++;
    }
    return count;
  }));

  restores.push(stub(Course, 'find', (filter) => {
    const matched = Array.from(courses.values()).filter((c) => !filter.userId || c.userId === filter.userId);
    const chain = {
      sort: () => chain,
      skip: () => chain,
      limit: () => chain,
      select: async () => matched,
    };
    return chain;
  }));

  restores.push(stub(Course, 'findOne', (filter) => {
    let res = null;
    for (const c of courses.values()) {
      if (filter._id && c._id !== filter._id) continue;
      if (filter.userId && c.userId !== filter.userId) continue;
      res = c;
      break;
    }
    return {
      select: async () => res,
      then: (resolve, reject) => Promise.resolve(res).then(resolve, reject),
    };
  }));

  restores.push(stub(Course, 'findOneAndUpdate', async (filter, update) => {
    const c = courses.get(filter._id);
    if (!c || c.userId !== filter.userId) return null;
    if (update.$set) {
      for (const [k, v] of Object.entries(update.$set)) {
        const parts = k.split('.');
        if (parts[0] === 'modules' && parts[2] === 'lessons') {
          c.modules[Number(parts[1])].lessons[Number(parts[3])][parts[4]] = v;
        }
      }
    }
    return c;
  }));

  restores.push(stub(Course, 'deleteMany', async (filter) => {
    const ids = (filter.userId && filter.userId.$in) || [];
    let count = 0;
    for (const [cid, c] of courses.entries()) {
      if (ids.includes(c.userId)) {
        courses.delete(cid);
        count++;
      }
    }
    return { deletedCount: count };
  }));

  restores.push(stub(aiService, 'generateCourseStructure', async (topic) => {
    await new Promise((r) => setTimeout(r, 15));
    return { title: `${topic} Course`, description: `Learn ${topic}`, modules: [] };
  }));

  restores.push(stub(aiService, 'generateLesson', async (_ct, _mt, lessonTitle) => ({
    title: lessonTitle,
    objectives: ['Obj 1'],
    content: [
      { type: 'heading', text: 'Intro' },
      { type: 'paragraph', text: 'Explanation' },
      { type: 'mcq', question: 'Q1?', options: ['A', 'B', 'C', 'D'], answer: 0, explanation: 'Exp' },
    ],
  })));

  restores.push(stub(youtubeService, 'searchYouTubeVideo', async () => ({
    videoId: 'dQw4w9WgXcQ',
    title: 'Sample Video',
    thumbnail: '',
  })));

  let guestA;
  let guestACookie;
  let guestB;
  let guestBCookie;
  let registeredUser;

  await test('1. First guest session sets HttpOnly cookie, hashes device ID, and grants 2 attempts', async () => {
    const res = createRes();
    await authController.guestAuth({ headers: {} }, res);
    assert.strictEqual(res.statusCode, 201);
    assert.strictEqual(res.body.authProvider, 'guest');
    assert.strictEqual(res.body.isGuest, true);
    assert.strictEqual(res.body.guestCoursesGenerated, 0);
    assert.strictEqual(res.body.maxGuestCourses, 2);

    const cookie = res.cookies.ttl_guest_device;
    assert.ok(cookie && /^[0-9a-f]{64}$/i.test(cookie.val));
    assert.strictEqual(cookie.opts.httpOnly, true);

    const expectedHash = crypto.createHash('sha256').update(cookie.val).digest('hex');
    assert.ok(guestDevices.has(expectedHash));
    assert.strictEqual(users.get(res.body._id).guestDeviceHash, expectedHash);
    assert.notStrictEqual(expectedHash, cookie.val);

    guestA = res.body;
    guestACookie = cookie.val;
  });

  await test('2. guestAuthLimiter is configured as express-rate-limit middleware', () => {
    assert.strictEqual(typeof guestAuthLimiter, 'function');
  });

  await test('3. Guest cannot use local-only password login or forgot-password', async () => {
    const loginRes = createRes();
    await authController.loginUser({ body: { email: guestA.email, password: 'anypassword' } }, loginRes);
    assert.strictEqual(loginRes.statusCode, 400);

    const forgotRes = createRes();
    await authController.forgotPassword({ body: { email: guestA.email } }, forgotRes);
    assert.strictEqual(forgotRes.statusCode, 200);
    assert.strictEqual(users.get(guestA._id).passwordResetToken, undefined);
  });

  await test('4. Concurrent generateCourse requests for Device A never exceed 2 courses', async () => {
    const guestUser = users.get(guestA._id);
    const topics = ['React', 'Docker', 'Kubernetes', 'GraphQL', 'Rust'];
    const responses = await Promise.all(
      topics.map((topic) => {
        const res = createRes();
        return courseController.generateCourse({ body: { topic }, user: guestUser }, res).then(() => res);
      })
    );

    const created = responses.filter((r) => r.statusCode === 201);
    const blocked = responses.filter((r) => r.statusCode === 403 && r.body?.guestLimitReached);
    assert.strictEqual(created.length, 2);
    assert.strictEqual(blocked.length, 3);
    assert.strictEqual(guestDevices.get(guestUser.guestDeviceHash).coursesGenerated, 2);
  });

  await test('5. Logout + re-entering guest mode on same device restores 0 remaining attempts and blocks 3rd course', async () => {
    const resReenter = createRes();
    await authController.guestAuth({ headers: { cookie: `ttl_guest_device=${guestACookie}` } }, resReenter);
    assert.strictEqual(resReenter.statusCode, 201);
    assert.notStrictEqual(resReenter.body._id, guestA._id);
    assert.strictEqual(resReenter.body.guestCoursesGenerated, 2);

    // getCourses for the new session returns total: 0, but guestCoursesGenerated: 2
    const listRes = createRes();
    await courseController.getCourses({ query: {}, user: users.get(resReenter.body._id) }, listRes);
    assert.strictEqual(listRes.statusCode, 200);
    assert.strictEqual(listRes.body.total, 0);
    assert.strictEqual(listRes.body.guestCoursesGenerated, 2);

    // Attempting to generate another course on the new guest session is blocked
    const genRes = createRes();
    await courseController.generateCourse({ body: { topic: 'Python' }, user: users.get(resReenter.body._id) }, genRes);
    assert.strictEqual(genRes.statusCode, 403);
    assert.strictEqual(genRes.body.guestLimitReached, true);
  });

  await test('6. Fresh browser/device receives its own 2 attempts and rolls back on DB failure', async () => {
    const resB = createRes();
    await authController.guestAuth({ headers: {} }, resB);
    assert.strictEqual(resB.statusCode, 201);
    assert.strictEqual(resB.body.guestCoursesGenerated, 0);
    guestB = resB.body;
    guestBCookie = resB.cookies.ttl_guest_device.val;
    assert.notStrictEqual(guestBCookie, guestACookie);

    const restoreCreate = stub(Course, 'create', async () => {
      throw new Error('Simulated DB failure');
    });
    const failRes = createRes();
    await courseController.generateCourse({ body: { topic: 'Python' }, user: users.get(guestB._id) }, failRes);
    restoreCreate();
    assert.strictEqual(failRes.statusCode, 400);
    assert.strictEqual(guestDevices.get(users.get(guestB._id).guestDeviceHash).coursesGenerated, 0);
  });

  await test('7. Registered user is unaffected and not restricted by 2-course guest limit', async () => {
    registeredUser = await User.create({
      name: 'Alice',
      email: 'alice@example.com',
      authProvider: 'local',
      isEmailVerified: true,
    });
    for (const topic of ['Node', 'SQL', 'Linux']) {
      const res = createRes();
      await courseController.generateCourse({ body: { topic }, user: registeredUser }, res);
      assert.strictEqual(res.statusCode, 201);
    }
  });

  await test('8. Guest can access own course, generate lesson, submit quiz, toggle progress; cross-user blocked', async () => {
    const guestACourse = Array.from(courses.values()).find((c) => c.userId === guestA._id);
    const regCourse = Array.from(courses.values()).find((c) => c.userId === registeredUser._id);

    const lesRes = createRes();
    await courseController.generateLessonContent(
      { params: { id: guestACourse._id, moduleIndex: '0', lessonIndex: '0' }, user: users.get(guestA._id) },
      lesRes
    );
    assert.strictEqual(lesRes.statusCode, 200);
    assert.strictEqual(lesRes.body.modules[0].lessons[0].isGenerated, true);

    const quizRes = createRes();
    await courseController.submitQuizScore(
      { params: { id: guestACourse._id }, body: { moduleIndex: 0, lessonIndex: 0, score: 5, totalQuestions: 5 }, user: users.get(guestA._id) },
      quizRes
    );
    assert.strictEqual(quizRes.statusCode, 200);

    const progRes = createRes();
    await courseController.markLessonComplete(
      { params: { id: guestACourse._id }, body: { moduleIndex: 0, lessonIndex: 0 }, user: users.get(guestA._id) },
      progRes
    );
    assert.deepStrictEqual(progRes.body.completedLessons, ['0_0']);

    const ytBlocked = createRes();
    await courseController.getYoutubeVideo(
      { query: { query: 'linux', courseId: regCourse._id }, user: users.get(guestA._id) },
      ytBlocked
    );
    assert.strictEqual(ytBlocked.statusCode, 404);
  });

  await test('9. cleanupExpiredGuests deletes expired guest users & courses while preserving GuestDevice quota', async () => {
    const devHash = users.get(guestA._id).guestDeviceHash;
    users.get(guestA._id).guestExpiresAt = new Date(Date.now() - 5000);
    const result = await cleanupExpiredGuests();
    assert.strictEqual(result.deletedUsers, 1);
    assert.strictEqual(result.deletedCourses, 2);
    assert.strictEqual(users.has(guestA._id), false);
    assert.strictEqual(guestDevices.has(devHash), true);
    assert.strictEqual(guestDevices.get(devHash).coursesGenerated, 2);
  });

  restores.forEach((fn) => fn());
  console.log(`\nResults: ${passed} passed | ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
})();
