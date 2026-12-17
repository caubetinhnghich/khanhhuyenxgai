const test = require('node:test');
const assert = require('node:assert/strict');
const pdfjs = import('pdfjs-dist/legacy/build/pdf.mjs');
const { exportDocument } = require('../src/services/document-export');

const exam = {
  title: 'Kiểm tra Toán lớp 3',
  subject: 'math',
  grade: 3,
  semester: 1,
  school_year: '2026-2027',
  duration_minutes: 40,
  header: { schoolName: 'Trường Tiểu học Ánh Dương', className: '3A' },
};
const questions = [{
  sequence_number: 1,
  question_type: 'multiple_choice',
  prompt: 'Tính: 8 × 3 = ?',
  stimulus: '',
  choices: [{ key: 'A', text: '24' }, { key: 'B', text: '21' }],
  correct_answer: 'A',
  explanation: '8 nhân 3 bằng 24.',
  rubric: {},
  points: 10,
}];
const matrix = [{
  topic_name: 'Phép nhân',
  difficulty_level: 'recognition',
  question_count: 1,
  points: 10,
}];

test('exports Vietnamese/math text to A4 PDF without putting answers in the question paper', async () => {
  const pdf = await exportDocument(exam, questions, matrix, 'pdf', 'paper');
  const { getDocument } = await pdfjs;
  const document = await getDocument({ data: new Uint8Array(pdf) }).promise;
  const page = await document.getPage(1);
  const content = await page.getTextContent();
  const text = content.items.map((item) => item.str).join(' ');
  assert.match(text, /Trường Tiểu học Ánh Dương/);
  assert.match(text, /Tính: 8 × 3/);
  assert.doesNotMatch(text, /8 nhân 3 bằng 24/);
});

test('exports a separate DOCX answer key', async () => {
  const docx = await exportDocument(exam, questions, matrix, 'docx', 'answers');
  assert.equal(docx.subarray(0, 2).toString('ascii'), 'PK');
  assert.ok(docx.length > 1000);
});
