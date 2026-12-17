const crypto = require('node:crypto');
const express = require('express');
const { z } = require('zod');
const { createQuestion } = require('../services/math-generator');
const { createTextVariation } = require('../services/question-variation');
const { isRepeatedQuestion, sha256 } = require('../services/question-content');
const {
  assignmentSchema,
  classSchema,
  manualGradeSchema,
  startSubmissionSchema,
  submitAnswersSchema,
} = require('../validation-assignments');

function createClassAssignmentRouter({ auth, publicClient, provider, studentLimiter, logger }) {
  const router = express.Router();

  router.get('/classes', auth.requireAuth, auth.requireRole(null), async (req, res, next) => {
    const { data, error } = await req.supabase
      .from('classes')
      .select('id, name, school_year, created_at')
      .order('created_at', { ascending: false });
    if (error) return next(error);
    return res.json({ data });
  });

  router.post('/classes', auth.requireAuth, auth.requireRole(null), async (req, res, next) => {
    const parsed = classSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: { message: 'Thông tin lớp/nhóm chưa hợp lệ.' } });
    const { data, error } = await req.supabase
      .from('classes')
      .insert({
        owner_id: req.user.id,
        name: parsed.data.name,
        school_year: parsed.data.schoolYear,
      })
      .select('id, name, school_year, created_at')
      .single();
    if (error) return next(error);
    return res.status(201).json({ data });
  });

  router.get('/classes/:classId/assignments', auth.requireAuth, auth.requireRole(null), async (req, res, next) => {
    const { data, error } = await req.supabase
      .from('assignments')
      .select('id, class_id, exam_id, access_code, due_at, status, show_score_on_submit, created_at, exam:exams(title, subject, grade)')
      .eq('class_id', req.params.classId)
      .order('created_at', { ascending: false });
    if (error) return next(error);
    return res.json({ data });
  });

  router.post('/classes/:classId/assignments', auth.requireAuth, auth.requireRole(null), async (req, res, next) => {
    const parsed = assignmentSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: { message: 'Thông tin giao đề chưa hợp lệ.' } });

    const { data: classRow, error: classError } = await req.supabase
      .from('classes')
      .select('id, owner_id')
      .eq('id', req.params.classId)
      .maybeSingle();
    if (classError) return next(classError);
    if (!classRow || classRow.owner_id !== req.user.id) {
      return res.status(404).json({ error: { message: 'Không tìm thấy lớp hoặc bạn không có quyền.' } });
    }

    const { data: exam, error: examError } = await req.supabase
      .from('exams')
      .select('id, owner_id, subject, grade, semester')
      .eq('id', parsed.data.examId)
      .maybeSingle();
    if (examError) return next(examError);
    if (!exam || (req.profile.role !== 'admin' && exam.owner_id !== req.user.id)) {
      return res.status(404).json({ error: { message: 'Không tìm thấy đề nháp bạn được phép giao.' } });
    }

    const { data: questions, error: questionError } = await req.supabase
      .from('exam_questions')
      .select('*, topic:curriculum_topics(id, name, slug), template:question_templates(id, template_key, prompt_template, answer_handler_key, question_type, difficulty_level, topic:curriculum_topics(id, name, slug))')
      .eq('exam_id', exam.id)
      .order('sequence_number');
    if (questionError) return next(questionError);
    if (!questions || questions.length === 0) {
      return res.status(422).json({ error: { message: 'Đề chưa có câu hỏi để giao.' } });
    }

    let history = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await req.supabase
        .from('delivered_questions')
        .select('content_hash, normalized_content, template_key, number_set_hash')
        .eq('class_id', classRow.id)
        .range(offset, offset + 999);
      if (error) return next(error);
      history = history.concat(data || []);
      if (!data || data.length < 1000) break;
    }

    const selectedQuestions = [];
    for (const original of questions) {
      let candidate = original;
      const repeated = () => isRepeatedQuestion(candidate, [
        ...history,
        ...selectedQuestions.map((question) => ({
          content_hash: question.content_hash,
          normalized_content: question.normalized_content,
          template_key: question.template_key,
          number_set_hash: question.number_set_hash,
        })),
      ]);

      if (repeated()) {
        let accepted = false;
        const template = Array.isArray(original.template) ? original.template[0] : original.template;
        const topic = Array.isArray(original.topic) ? original.topic[0] : original.topic;
        for (let attempt = 0; attempt < 5; attempt += 1) {
          if (template && exam.subject === 'math') {
            candidate = createQuestion(template, exam.grade, exam.semester, original.difficulty_level);
            candidate.points = original.points;
            candidate.source_question_id = original.id;
          } else if (provider && exam.subject === 'vietnamese' && topic) {
            try {
              candidate = await createTextVariation({
                provider,
                question: original,
                topic,
                grade: exam.grade,
                semester: exam.semester,
                sourceText: original.stimulus || original.prompt,
              });
              candidate.points = original.points;
              candidate.topic_id = original.topic_id;
              candidate.source_question_id = original.id;
            } catch (error) {
              logger.error('Failed to regenerate repeated Vietnamese question', { message: error.message });
              continue;
            }
          } else {
            break;
          }
          if (!repeated()) {
            accepted = true;
            break;
          }
        }
        if (!accepted) {
          return res.status(409).json({
            error: { message: `Không tìm được câu mới cho câu số ${original.sequence_number} sau tối đa 5 lần thử. Hãy sửa câu hoặc chọn đề khác.` },
          });
        }
      } else {
        candidate.source_question_id = original.id;
      }

      selectedQuestions.push(candidate);
    }

    const dueAt = parsed.data.dueAt || null;
    if (dueAt && new Date(dueAt).getTime() <= Date.now()) {
      return res.status(400).json({ error: { message: 'Hạn nộp phải là thời điểm trong tương lai.' } });
    }

    let assignment;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const accessCode = crypto.randomBytes(5).toString('hex').toUpperCase();
      const { data, error } = await req.supabase
        .from('assignments')
        .insert({
          class_id: classRow.id,
          owner_id: req.user.id,
          exam_id: exam.id,
          access_code: accessCode,
          due_at: dueAt,
          show_score_on_submit: parsed.data.showScoreOnSubmit,
        })
        .select('id, access_code, due_at, status')
        .single();
      if (!error) {
        assignment = data;
        break;
      }
      if (error.code !== '23505') return next(error);
    }
    if (!assignment) return res.status(503).json({ error: { message: 'Không tạo được mã giao đề duy nhất. Vui lòng thử lại.' } });

    const assignmentQuestions = selectedQuestions.map((question, index) => ({
      assignment_id: assignment.id,
      source_question_id: question.source_question_id || question.id,
      sequence_number: index + 1,
      question_type: question.question_type,
      difficulty_level: question.difficulty_level,
      stimulus: question.stimulus || '',
      prompt: question.prompt,
      choices: question.choices || [],
      correct_answer: question.correct_answer,
      rubric: question.rubric || {},
      points: question.points,
      template_key: question.template_key || null,
      parameters: question.parameters || {},
      normalized_content: question.normalized_content,
      content_hash: question.content_hash,
      number_set_hash: question.number_set_hash || null,
    }));
    const { data: storedQuestions, error: storedQuestionError } = await req.supabase
      .from('assignment_questions')
      .insert(assignmentQuestions)
      .select('id, sequence_number, content_hash, normalized_content, template_key, number_set_hash, parameters');
    if (storedQuestionError) {
      const { error: cleanupError } = await req.supabase.from('assignments').delete().eq('id', assignment.id);
      if (cleanupError) logger.error('Failed to clean up partial assignment after question insert failure', cleanupError);
      if (storedQuestionError.code === '23505') {
        return res.status(409).json({ error: { message: 'Một câu đã được giao đồng thời cho lớp này. Hãy thử lại.' } });
      }
      return next(storedQuestionError);
    }

    const deliveredRows = storedQuestions.map((question, index) => ({
      class_id: classRow.id,
      assignment_id: assignment.id,
      assignment_question_id: question.id,
      content_hash: question.content_hash,
      normalized_content: question.normalized_content,
      template_key: question.template_key,
      number_set_hash: question.number_set_hash,
      parameters: question.parameters,
    }));
    const { error: historyError } = await req.supabase.from('delivered_questions').insert(deliveredRows);
    if (historyError) {
      const { error: cleanupError } = await req.supabase.from('assignments').delete().eq('id', assignment.id);
      if (cleanupError) logger.error('Failed to clean up partial assignment after history insert failure', cleanupError);
      if (historyError.code === '23505') {
        return res.status(409).json({ error: { message: 'Một câu đã được giao gần như đồng thời cho lớp này. Hãy tạo lại đề.' } });
      }
      return next(historyError);
    }

    return res.status(201).json({
      data: {
        ...assignment,
        classId: classRow.id,
        examId: exam.id,
        link: `${req.protocol}://${req.get('host')}/?assignment=${assignment.access_code}`,
      },
    });
  });

  router.post('/assignments/:assignmentId/close', auth.requireAuth, auth.requireRole(null), async (req, res, next) => {
    const { data: assignment, error: assignmentError } = await req.supabase
      .from('assignments')
      .select('id, owner_id, status')
      .eq('id', req.params.assignmentId)
      .maybeSingle();
    if (assignmentError) return next(assignmentError);
    if (!assignment || (assignment.owner_id !== req.user.id && req.profile.role !== 'admin')) {
      return res.status(404).json({ error: { message: 'Không tìm thấy bài giao hoặc bạn không có quyền.' } });
    }
    if (assignment.status === 'closed') {
      return res.json({ data: assignment });
    }

    const { data, error } = await req.supabase
      .from('assignments')
      .update({ status: 'closed' })
      .eq('id', assignment.id)
      .select('id, owner_id, status')
      .single();
    if (error) return next(error);
    return res.json({ data });
  });

  router.post('/assignments/:code/submissions', studentLimiter, async (req, res, next) => {
    const parsed = startSubmissionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: { message: 'Nhập tên gọi hoặc mã học sinh (tối đa 80 ký tự).' } });

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = sha256(rawToken);
    const { data: submissionId, error: startError } = await publicClient.rpc('start_assignment', {
      p_access_code: req.params.code,
      p_student_label: parsed.data.studentLabel,
      p_access_token_hash: tokenHash,
    });
    if (startError) {
      if (startError.code === 'P0002') return res.status(404).json({ error: { message: 'Mã đề không hợp lệ, đã đóng hoặc quá hạn.' } });
      return next(startError);
    }
    const { data: questions, error: questionsError } = await publicClient.rpc('get_assignment_questions', {
      p_access_code: req.params.code,
      p_submission_id: submissionId,
      p_access_token_hash: tokenHash,
    });
    if (questionsError) return next(questionsError);
    return res.status(201).json({
      data: { submissionId, accessToken: rawToken, questions },
    });
  });

  router.get('/assignments/:code/submissions/:submissionId/questions', studentLimiter, async (req, res, next) => {
    const rawToken = req.get('x-submission-token') || '';
    const { data, error } = await publicClient.rpc('get_assignment_questions', {
      p_access_code: req.params.code,
      p_submission_id: req.params.submissionId,
      p_access_token_hash: sha256(rawToken),
    });
    if (error) {
      if (error.code === 'P0002') return res.status(404).json({ error: { message: 'Không tìm thấy bài làm hoặc phiên đã hết hạn.' } });
      return next(error);
    }
    return res.json({ data });
  });

  router.post('/assignments/:code/submissions/:submissionId/submit', studentLimiter, async (req, res, next) => {
    const parsed = submitAnswersSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: { message: 'Dữ liệu bài làm chưa hợp lệ.' } });
    const rawToken = req.get('x-submission-token') || '';
    const { data, error } = await publicClient.rpc('submit_assignment', {
      p_access_code: req.params.code,
      p_submission_id: req.params.submissionId,
      p_access_token_hash: sha256(rawToken),
      p_answers: parsed.data.answers,
    });
    if (error) {
      if (error.code === 'P0002') return res.status(404).json({ error: { message: 'Bài làm không hợp lệ, đã nộp hoặc quá hạn.' } });
      if (error.code === '22023') return res.status(400).json({ error: { message: 'Một hoặc nhiều câu trả lời không thuộc bài này.' } });
      return next(error);
    }
    return res.json({ data });
  });

  router.get('/assignments/:assignmentId/submissions', auth.requireAuth, auth.requireRole(null), async (req, res, next) => {
    const { data, error } = await req.supabase
      .from('submissions')
      .select('id, assignment_id, student_label, status, started_at, submitted_at, auto_score, manual_score, teacher_feedback')
      .eq('assignment_id', req.params.assignmentId)
      .order('started_at', { ascending: false });
    if (error) return next(error);
    return res.json({ data });
  });

  router.get('/submissions/:submissionId', auth.requireAuth, auth.requireRole(null), async (req, res, next) => {
    const { data: submission, error: submissionError } = await req.supabase
      .from('submissions')
      .select('id, assignment_id, student_label, status, started_at, submitted_at, auto_score, manual_score, teacher_feedback')
      .eq('id', req.params.submissionId)
      .maybeSingle();
    if (submissionError) return next(submissionError);
    if (!submission) return res.status(404).json({ error: { message: 'Không tìm thấy bài làm hoặc bạn không có quyền.' } });

    const [answerResult, questionResult] = await Promise.all([
      req.supabase.from('submission_answers')
        .select('id, assignment_question_id, answer_payload, auto_points, manual_points, feedback, graded_at')
        .eq('submission_id', submission.id),
      req.supabase.from('assignment_questions')
        .select('id, sequence_number, question_type, stimulus, prompt, choices, correct_answer, points, rubric')
        .eq('assignment_id', submission.assignment_id)
        .order('sequence_number'),
    ]);
    if (answerResult.error) return next(answerResult.error);
    if (questionResult.error) return next(questionResult.error);
    return res.json({ data: { submission, answers: answerResult.data, questions: questionResult.data } });
  });

  router.patch('/submissions/:submissionId/answers/:questionId/grade', auth.requireAuth, auth.requireRole(null), async (req, res, next) => {
    const parsed = manualGradeSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: { message: 'Điểm hoặc nhận xét chấm chưa hợp lệ.' } });
    const { data, error } = await req.supabase.rpc('grade_submission_answer', {
      p_submission_id: req.params.submissionId,
      p_assignment_question_id: req.params.questionId,
      p_manual_points: parsed.data.points,
      p_feedback: parsed.data.feedback,
    });
    if (error) {
      if (error.code === 'P0002') return res.status(404).json({ error: { message: 'Không tìm thấy bài làm hoặc bạn không có quyền chấm.' } });
      if (error.code === '22023') return res.status(400).json({ error: { message: 'Câu này không thể chấm tự luận hoặc điểm vượt quá điểm tối đa.' } });
      return next(error);
    }
    return res.json({ data });
  });

  return router;
}

module.exports = { createClassAssignmentRouter };
