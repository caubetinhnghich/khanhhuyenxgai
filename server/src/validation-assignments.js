const { z } = require('zod');

const classSchema = z.object({
  name: z.string().trim().min(1).max(120),
  schoolYear: z.string().trim().regex(/^\d{4}-\d{4}$/),
});

const assignmentSchema = z.object({
  examId: z.uuid(),
  dueAt: z.iso.datetime().nullable().optional(),
  showScoreOnSubmit: z.coerce.boolean().default(false),
});

const startSubmissionSchema = z.object({
  studentLabel: z.string().trim().min(1).max(80),
});

const submitAnswersSchema = z.object({
  answers: z.array(z.object({
    question_id: z.uuid(),
    answer: z.string().max(2000).optional().default(''),
  })).max(200),
});

const manualGradeSchema = z.object({
  points: z.coerce.number().min(0).max(10),
  feedback: z.string().trim().max(1000).optional().default(''),
});

module.exports = {
  assignmentSchema,
  classSchema,
  manualGradeSchema,
  startSubmissionSchema,
  submitAnswersSchema,
};
