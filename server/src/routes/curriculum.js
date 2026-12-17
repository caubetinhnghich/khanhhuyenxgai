const express = require('express');
const { createAuthMiddleware } = require('../middleware/auth');

function createCurriculumRouter(clients) {
  const router = express.Router();
  const auth = createAuthMiddleware(clients);

  router.get('/', auth.optionalAuth, async (req, res, next) => {
    let query = req.supabase
      .from('curriculum_topics')
      .select('id, subject, grade, semester, slug, name, description, curriculum_version')
      .eq('active', true)
      .order('grade')
      .order('semester')
      .order('name');

    if (req.query.subject) {
      if (!['math', 'vietnamese'].includes(req.query.subject)) {
        return res.status(400).json({ error: { message: 'Môn học không hợp lệ.' } });
      }
      query = query.eq('subject', req.query.subject);
    }
    if (req.query.grade) {
      const grade = Number(req.query.grade);
      if (!Number.isInteger(grade) || grade < 1 || grade > 5) {
        return res.status(400).json({ error: { message: 'Lớp phải từ 1 đến 5.' } });
      }
      query = query.eq('grade', grade);
    }
    if (req.query.semester) {
      const semester = Number(req.query.semester);
      if (!Number.isInteger(semester) || semester < 1 || semester > 2) {
        return res.status(400).json({ error: { message: 'Học kỳ phải là 1 hoặc 2.' } });
      }
      query = query.eq('semester', semester);
    }

    const { data, error } = await query;
    if (error) return next(error);
    return res.json({ data });
  });

  return router;
}

module.exports = { createCurriculumRouter };
