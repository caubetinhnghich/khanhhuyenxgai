const test = require('node:test');
const assert = require('node:assert/strict');
const { practiceScoreSchema, validateFile } = require('../src/validation');

test('accepts a PDF only when its signature is present', () => {
  const pdf = Buffer.from('%PDF-1.7\nexample');
  assert.equal(validateFile(pdf, 'de-toan.pdf').valid, true);
  assert.equal(validateFile(Buffer.from('not a pdf'), 'de-toan.pdf').valid, false);
});

test('accepts DOCX zip signatures and rejects unsupported extensions', () => {
  const docx = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
  assert.equal(validateFile(docx, 'de-tieng-viet.docx').valid, true);
  assert.equal(validateFile(docx, 'de-tieng-viet.doc').valid, false);
});

test('validates practice answers and rejects duplicate question submissions', () => {
  const questionId = '95e91a39-7c5e-4411-890a-cf605ddc5f00';
  assert.equal(practiceScoreSchema.safeParse({
    answers: [{ question_id: questionId, answer: 'A' }],
  }).success, true);
  assert.equal(practiceScoreSchema.safeParse({
    answers: [
      { question_id: questionId, answer: 'A' },
      { question_id: questionId, answer: 'B' },
    ],
  }).success, false);
});
