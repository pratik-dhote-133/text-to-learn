// server/tests/courseController.test.js
'use strict';

const assert = require('assert');

// Load modules directly
const courseController = require('../controllers/courseController');
const Course = require('../models/Course');
const aiService = require('../services/aiService');

// Simple mock response object
function createRes() {
  const res = {};
  res.statusCode = null;
  res.body = null;
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => { res.body = obj; return res; };
  return res;
}

async function runGenerate(topic) {
  const req = { body: { topic }, user: { _id: 'testUser' } };
  const res = createRes();
  await courseController.generateCourse(req, res);
  return res;
}

function stub(module, method, impl) {
  const original = module[method];
  module[method] = impl;
  return () => { module[method] = original; };
}

(async () => {
  console.log('\n----- Course Generation Validation Tests -----');
  const restoreAI = stub(aiService, 'generateCourseStructure', async () => ({ title: 'Demo', description: 'Demo', modules: [] }));
  const restoreCreate = stub(Course, 'create', async () => ({ _id: 'c1', title: 'Demo', description: 'Demo', topic: 'demo', userId: 'testUser' }));

  const validTopics = ['C++', 'C#', 'Node.js', 'AI/ML', 'HTML/CSS', 'React', 'Advanced Data Structures'];
  for (const t of validTopics) {
    const res = await runGenerate(t);
    try {
      assert.strictEqual(res.statusCode, 201, `Expected 201 for \"${t}\"`);
      console.log(`✔️  accept valid topic: ${t}`);
    } catch (e) {
      console.error(`❌  reject valid topic: ${t} – ${e.message}`);
    }
  }

  const emptyRes = await runGenerate('   ');
  try {
    assert.strictEqual(emptyRes.statusCode, 400);
    console.log('✔️  reject empty topic');
  } catch (e) {
    console.error('❌  empty topic not rejected:', e.message);
  }

  const long = 'a'.repeat(101);
  const longRes = await runGenerate(long);
  try {
    assert.strictEqual(longRes.statusCode, 400);
    console.log('✔️  reject overly long topic');
  } catch (e) {
    console.error('❌  long topic not rejected:', e.message);
  }

  restoreAI();
  restoreCreate();
})();
