const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calculateAnswer,
  createExamQuestions,
  validateDistribution,
} = require('../src/services/math-generator');
const {
  contentHash,
  isRepeatedQuestion,
  normalizeText,
  numberSetHash,
} = require('../src/services/question-content');

function seededRandom(seed = 41) {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

function template(templateKey, difficultyLevel, promptTemplate, questionType = 'multiple_choice') {
  return {
    id: `${templateKey}-id`,
    template_key: templateKey,
    prompt_template: promptTemplate,
    answer_handler_key: templateKey,
    question_type: questionType,
    difficulty_level: difficultyLevel,
    topic: { id: 'topic-id', name: 'Số và phép tính' },
  };
}

test('computes exact math answers and rejects inexact division', () => {
  assert.equal(calculateAnswer('add_within_range', { a: 12, b: 9 }), 21);
  assert.equal(calculateAnswer('rectangle_area', { length: 8, width: 3 }), 24);
  assert.throws(() => calculateAnswer('divide_exact', { dividend: 10, divisor: 3 }), /phép chia hết/);
});

test('generates the requested level counts, distinct number sets, and a 10-point total', () => {
  const templates = [
    template('add_within_range', 'recognition', 'Tính: {a} + {b} = ?'),
    template('find_missing_addend', 'comprehension', 'Tìm số: {a} + ? = {total}', 'short_answer'),
    template('word_problem_add', 'application', 'Có {a} đồ vật, thêm {b} đồ vật. Hỏi có bao nhiêu?'),
  ];
  const questions = createExamQuestions(
    templates,
    2,
    1,
    10,
    { recognition: 50, comprehension: 30, application: 20 },
    seededRandom(),
  );
  assert.equal(questions.length, 10);
  assert.equal(questions.filter((question) => question.difficulty_level === 'recognition').length, 5);
  assert.equal(questions.filter((question) => question.difficulty_level === 'comprehension').length, 3);
  assert.equal(questions.filter((question) => question.difficulty_level === 'application').length, 2);
  assert.equal(questions.reduce((sum, question) => sum + question.points, 0), 10);
  assert.equal(new Set(questions.map((question) => question.number_set_hash)).size, questions.length);
  for (const question of questions) {
    if (question.question_type === 'multiple_choice') {
      assert.equal(new Set(question.choices.map((choice) => choice.text)).size, 4);
      assert.equal(question.choices.some((choice) => choice.key === question.correct_answer), true);
    } else {
      assert.equal(Number(question.correct_answer) >= 0, true);
    }
  }
});

test('validates percentage totals and recognizes repeated or changed-number templates', () => {
  assert.throws(() => validateDistribution({ recognition: 50, comprehension: 30, application: 10 }), /tổng bằng 100/);
  const original = {
    template_key: 'word_problem_add',
    normalized_content: normalizeText('Có 12 đồ vật, thêm 5 đồ vật. Hỏi có bao nhiêu?'),
    content_hash: contentHash('Có 12 đồ vật, thêm 5 đồ vật. Hỏi có bao nhiêu?'),
    number_set_hash: numberSetHash('word_problem_add', { a: 12, b: 5 }),
  };
  assert.equal(isRepeatedQuestion(original, [original]), true);
  const changedNumbers = {
    ...original,
    normalized_content: normalizeText('Có 20 đồ vật, thêm 3 đồ vật. Hỏi có bao nhiêu?'),
    content_hash: contentHash('Có 20 đồ vật, thêm 3 đồ vật. Hỏi có bao nhiêu?'),
    number_set_hash: numberSetHash('word_problem_add', { a: 20, b: 3 }),
  };
  assert.equal(isRepeatedQuestion(changedNumbers, [original]), false);
});
