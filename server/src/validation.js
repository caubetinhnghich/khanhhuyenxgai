const { z } = require('zod');

const signupSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(8).max(128),
  displayName: z.string().trim().min(1).max(80),
});

const loginSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(128),
});

const examSchema = z.object({
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().max(2000).optional().default(''),
  subject: z.enum(['math', 'vietnamese']),
  grade: z.coerce.number().int().min(1).max(5),
  semester: z.coerce.number().int().min(1).max(2),
  examType: z.enum(['practice', 'midterm', 'final', 'other']),
  schoolYear: z.string().trim().regex(/^\d{4}-\d{4}$/),
  source: z.string().trim().max(160).optional().default(''),
});

const adminExamUpdateSchema = z.object({
  title: z.string().trim().min(3).max(160).optional(),
  description: z.string().trim().max(2000).optional(),
  subject: z.enum(['math', 'vietnamese']).optional(),
  grade: z.coerce.number().int().min(1).max(5).optional(),
  semester: z.coerce.number().int().min(1).max(2).optional(),
  examType: z.enum(['practice', 'midterm', 'final', 'other']).optional(),
  schoolYear: z.string().trim().regex(/^\d{4}-\d{4}$/).optional(),
  source: z.string().trim().max(160).optional(),
}).refine((value) => Object.keys(value).length > 0, 'Cần có ít nhất một trường để cập nhật.');

const reportSchema = z.object({
  reason: z.string().trim().min(5).max(1000),
});

const mathGenerationSchema = z.object({
  title: z.string().trim().min(3).max(160),
  grade: z.coerce.number().int().min(1).max(5),
  semester: z.coerce.number().int().min(1).max(2),
  questionCount: z.coerce.number().int().min(3).max(40),
  durationMinutes: z.coerce.number().int().min(5).max(240).default(40),
  levelDistribution: z.object({
    recognition: z.coerce.number().int().min(0).max(100),
    comprehension: z.coerce.number().int().min(0).max(100),
    application: z.coerce.number().int().min(0).max(100),
  }).optional(),
  header: z.object({
    schoolName: z.string().trim().max(160).optional().default(''),
    studentName: z.string().trim().max(100).optional().default(''),
    className: z.string().trim().max(80).optional().default(''),
    timeLimit: z.string().trim().max(80).optional().default(''),
    teacherComment: z.string().trim().max(300).optional().default(''),
  }).optional().default({}),
});

const questionEditSchema = z.object({
  stimulus: z.string().trim().max(8000).optional(),
  prompt: z.string().trim().min(1).max(5000).optional(),
  choices: z.array(z.object({
    key: z.string().trim().min(1).max(8),
    text: z.string().trim().min(1).max(200),
  })).max(8).refine((choices) => new Set(choices.map((choice) => choice.key)).size === choices.length).optional(),
  correctAnswer: z.string().max(500).nullable().optional(),
  explanation: z.string().trim().max(2000).optional(),
  points: z.coerce.number().positive().max(10).optional(),
  rubric: z.record(z.string(), z.unknown()).optional(),
}).refine((value) => Object.keys(value).length > 0, 'Cần có ít nhất một trường để cập nhật.');

const pdfGenerationSchema = z.object({
  title: z.string().trim().min(3).max(160),
  subject: z.enum(['math', 'vietnamese']),
  grade: z.coerce.number().int().min(1).max(5),
  semester: z.coerce.number().int().min(1).max(2),
  questionCount: z.coerce.number().int().min(3).max(40),
  durationMinutes: z.coerce.number().int().min(5).max(240).default(40),
  levelDistribution: z.object({
    recognition: z.coerce.number().int().min(0).max(100),
    comprehension: z.coerce.number().int().min(0).max(100),
    application: z.coerce.number().int().min(0).max(100),
  }).optional(),
  header: z.object({
    schoolName: z.string().trim().max(160).optional().default(''),
    studentName: z.string().trim().max(100).optional().default(''),
    className: z.string().trim().max(80).optional().default(''),
    timeLimit: z.string().trim().max(80).optional().default(''),
    teacherComment: z.string().trim().max(300).optional().default(''),
  }).optional().default({}),
});

const practiceScoreSchema = z.object({
  answers: z.array(z.object({
    question_id: z.uuid(),
    answer: z.string().max(2000).optional().default(''),
  })).max(200).refine((answers) => new Set(answers.map((answer) => answer.question_id)).size === answers.length),
});

function validateFile(buffer, originalName) {
  const extension = originalName.toLowerCase().split('.').pop();

  if (extension === 'pdf') {
    const header = buffer.subarray(0, Math.min(buffer.length, 1024)).toString('ascii');
    return header.includes('%PDF-')
      ? { valid: true, contentType: 'application/pdf', extension }
      : { valid: false, reason: 'Tệp không có định dạng PDF hợp lệ.' };
  }

  if (extension === 'docx') {
    const isZip = buffer.length >= 4
      && buffer[0] === 0x50
      && buffer[1] === 0x4b
      && [0x03, 0x05, 0x07].includes(buffer[2])
      && [0x04, 0x06, 0x08].includes(buffer[3]);
    return isZip
      ? {
          valid: true,
          contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          extension,
        }
      : { valid: false, reason: 'Tệp không có định dạng Word .docx hợp lệ.' };
  }

  return { valid: false, reason: 'Chỉ chấp nhận PDF hoặc Word .docx.' };
}

module.exports = {
  adminExamUpdateSchema,
  examSchema,
  loginSchema,
  mathGenerationSchema,
  pdfGenerationSchema,
  practiceScoreSchema,
  questionEditSchema,
  reportSchema,
  signupSchema,
  validateFile,
};
