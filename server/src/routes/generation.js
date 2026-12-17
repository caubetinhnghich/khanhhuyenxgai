const express = require('express');
const { createDraftExam } = require('../services/exam-drafts');
const { createExamQuestions, validateDistribution } = require('../services/math-generator');
const { mathGenerationSchema } = require('../validation');

function createGenerationRouter({ auth, generationLimiter, logger }) {
  const router = express.Router();

  router.post('/math', generationLimiter, auth.requireAuth, auth.requireRole('member'), async (req, res, next) => {
    const parsed = mathGenerationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { message: 'Thông tin tạo đề Toán chưa hợp lệ.' } });
    }

    let distribution;
    try {
      distribution = validateDistribution(parsed.data.levelDistribution);
    } catch (error) {
      return res.status(400).json({ error: { message: error.message } });
    }

    const { data: remaining, error: quotaError } = await req.supabase.rpc('consume_generation_quota');
    if (quotaError) {
      if (quotaError.code === 'P0001') {
        return res.status(429).json({ error: { message: 'Bạn đã dùng hết 100 lượt tạo đề trong hôm nay.' } });
      }
      return next(quotaError);
    }

    const { data: templates, error: templateError } = await req.supabase
      .from('question_templates')
      .select('id, template_key, prompt_template, answer_handler_key, question_type, difficulty_level, topic:curriculum_topics!inner(id, name, grade, semester, slug, subject, active)')
      .eq('active', true)
      .eq('topic.active', true)
      .eq('topic.subject', 'math')
      .eq('topic.semester', parsed.data.semester)
      .lte('topic.grade', parsed.data.grade);
    if (templateError) return next(templateError);

    let questions;
    try {
      questions = createExamQuestions(
        templates || [],
        parsed.data.grade,
        parsed.data.semester,
        parsed.data.questionCount,
        distribution,
      );
    } catch (error) {
      return res.status(422).json({ error: { message: error.message } });
    }

    let exam;
    try {
      exam = await createDraftExam({
        supabase: req.supabase,
        ownerId: req.user.id,
        metadata: {
          title: parsed.data.title,
          subject: 'math',
          grade: parsed.data.grade,
          semester: parsed.data.semester,
          durationMinutes: parsed.data.durationMinutes,
          levelDistribution: distribution,
          header: parsed.data.header,
          schoolYear: `${new Date().getUTCFullYear()}-${new Date().getUTCFullYear() + 1}`,
          source: 'Tạo từ mẫu câu Toán',
          generationSource: 'math_template',
        },
        questions,
        logger,
      });
    } catch (error) {
      return next(error);
    }

    return res.status(201).json({
      data: {
        examId: exam.id,
        status: 'draft',
        remainingGenerations: remaining,
        message: 'Đã tạo đề nháp. Hãy xem lại câu hỏi và đáp án trước khi xuất hoặc giao đề.',
      },
    });
  });

  return router;
}

module.exports = { createGenerationRouter };
