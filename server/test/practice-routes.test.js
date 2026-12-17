const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const { createExamRouter } = require('../src/routes/exams');

test('public practice endpoints return questions without answers and score on the server', async (t) => {
  const examId = '95e91a39-7c5e-4411-890a-cf605ddc5f00';
  const questionId = '80f72afd-58eb-4575-8391-5419bfc2c0f1';
  const calls = [];
  const exam = {
    id: examId,
    title: 'Đề thử',
    subject: 'math',
    grade: 2,
    semester: 1,
    school_year: '2025-2026',
    duration_minutes: 40,
    total_points: 10,
    header: {},
    status: 'published',
    owner_id: 'teacher-id',
  };
  const query = {
    select() { return this; },
    eq() { return this; },
    maybeSingle: async () => ({
      data: exam,
      error: null,
    }),
  };
  const supabase = {
    from: (table) => {
      assert.equal(table, 'exams');
      return query;
    },
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === 'get_public_exam_questions') {
        return {
          data: [{
            question_id: questionId,
            sequence_number: 1,
            question_type: 'multiple_choice',
            stimulus: '',
            prompt: '2 + 3 = ?',
            choices: [{ key: 'A', text: '5' }],
            points: 10,
          }],
          error: null,
        };
      }
      return { data: { autoScore: 10, maxAutoPoints: 10, correctCount: 1, multipleChoiceCount: 1, manualQuestions: 0 }, error: null };
    },
  };
  const pass = (req, res, next) => {
    req.supabase = supabase;
    next();
  };
  const app = express();
  app.use(express.json());
  app.use('/api/v1/exams', createExamRouter({
    auth: { optionalAuth: pass, requireAuth: pass, requireRole: () => pass },
    uploadLimitBytes: 10 * 1024 * 1024,
    reportLimiter: pass,
    studentLimiter: pass,
    logger: console,
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1/exams/${examId}`;

  const questionsResponse = await fetch(`${baseUrl}/practice`);
  assert.equal(questionsResponse.status, 200);
  const questionsResult = await questionsResponse.json();
  assert.equal(questionsResult.data.questions[0].prompt, '2 + 3 = ?');
  assert.equal('correct_answer' in questionsResult.data.questions[0], false);

  const exportResponse = await fetch(`${baseUrl}/export?format=pdf&part=paper`);
  assert.equal(exportResponse.status, 200);
  assert.match(exportResponse.headers.get('content-type'), /application\/pdf/);
  assert.ok((await exportResponse.arrayBuffer()).byteLength > 0);

  const scoreResponse = await fetch(`${baseUrl}/practice/score`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ answers: [{ question_id: questionId, answer: 'A' }] }),
  });
  assert.equal(scoreResponse.status, 200);
  assert.equal((await scoreResponse.json()).data.autoScore, 10);
  assert.deepEqual(calls.map((call) => call.name), [
    'get_public_exam_questions',
    'get_public_exam_questions',
    'score_public_exam_practice',
  ]);

  const duplicateResponse = await fetch(`${baseUrl}/practice/score`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      answers: [
        { question_id: questionId, answer: 'A' },
        { question_id: questionId, answer: 'B' },
      ],
    }),
  });
  assert.equal(duplicateResponse.status, 400);
});
