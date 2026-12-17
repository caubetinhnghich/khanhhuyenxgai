const path = require('node:path');
const pdfmake = require('pdfmake');
const robotoFonts = require('pdfmake/fonts/Roboto');
const {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} = require('docx');

const fontRoot = path.resolve(path.dirname(require.resolve('pdfmake')), '../fonts');
pdfmake.addFonts(robotoFonts);
pdfmake.setUrlAccessPolicy(() => false);
pdfmake.setLocalAccessPolicy((candidate) => path.resolve(candidate).startsWith(`${fontRoot}${path.sep}`));

function documentTitle(exam) {
  return `${exam.title} — ${exam.subject === 'math' ? 'Toán' : 'Tiếng Việt'} lớp ${exam.grade}`;
}

function examHeader(exam) {
  const header = exam.header || {};
  return [
    { text: header.schoolName || 'TRƯỜNG: ........................................................', alignment: 'center', margin: [0, 0, 0, 5] },
    { text: documentTitle(exam), style: 'title', alignment: 'center' },
    { text: `Học kỳ ${exam.semester} · Năm học ${exam.school_year} · Thời gian: ${exam.duration_minutes} phút`, alignment: 'center', margin: [0, 0, 0, 12] },
    { text: `Họ và tên: ${header.studentName || '........................................'}    Lớp: ${header.className || '.............'}`, margin: [0, 0, 0, 5] },
    { text: 'Điểm: ....................    Nhận xét: ........................................................................', margin: [0, 0, 0, 12] },
  ];
}

function questionContent(question) {
  const content = [{
    text: `${question.sequence_number}. ${question.prompt} (${Number(question.points)} điểm)`,
    margin: [0, 8, 0, 4],
  }];
  for (const choice of question.choices || []) {
    content.push({ text: `${choice.key}. ${choice.text}`, margin: [18, 1, 0, 1] });
  }
  if (question.question_type !== 'multiple_choice') {
    content.push({ text: '........................................................................................', margin: [18, 5, 0, 4] });
  }
  return content;
}

function answerContent(question) {
  const answer = question.correct_answer === null ? 'Giáo viên chấm theo thang điểm.' : String(question.correct_answer);
  return [
    { text: `${question.sequence_number}. ${answer} (${Number(question.points)} điểm)`, bold: true, margin: [0, 8, 0, 3] },
    question.explanation ? { text: question.explanation, margin: [14, 0, 0, 2] } : null,
    question.rubric && Object.keys(question.rubric).length
      ? { text: `Thang điểm: ${JSON.stringify(question.rubric)}`, margin: [14, 0, 0, 2] }
      : null,
  ].filter(Boolean);
}

function matrixTable(matrices) {
  const rows = [
    [
      { text: 'Chủ đề', bold: true },
      { text: 'Mức độ', bold: true },
      { text: 'Số câu', bold: true },
      { text: 'Điểm', bold: true },
    ],
    ...matrices.map((row) => [
      row.topic_name,
      row.difficulty_level,
      String(row.question_count),
      Number(row.points).toFixed(2),
    ]),
  ];
  return {
    table: { headerRows: 1, widths: ['*', '*', 55, 55], body: rows },
    layout: 'lightHorizontalLines',
    margin: [0, 12, 0, 0],
  };
}

function createPdfDefinition(exam, questions, matrices, part) {
  const content = examHeader(exam);
  if (part === 'paper') {
    let lastStimulus = '';
    questions.forEach((question) => {
      if (question.stimulus && question.stimulus !== lastStimulus) {
        content.push({ text: question.stimulus, italics: true, margin: [0, 10, 0, 6] });
        lastStimulus = question.stimulus;
      }
      content.push(...questionContent(question));
    });
    if (exam.header && exam.header.teacherComment) {
      content.push({ text: `Lời nhận xét: ${exam.header.teacherComment}`, margin: [0, 14, 0, 0] });
    }
  } else if (part === 'answers') {
    content.push({ text: 'ĐÁP ÁN VÀ THANG ĐIỂM', style: 'section', margin: [0, 8, 0, 4] });
    questions.forEach((question) => content.push(...answerContent(question)));
  } else {
    content.push({ text: 'MA TRẬN ĐỀ', style: 'section', margin: [0, 8, 0, 4] });
    content.push(matrixTable(matrices));
  }

  return {
    pageSize: 'A4',
    pageMargins: [48, 45, 48, 48],
    defaultStyle: { font: 'Roboto', fontSize: 10, lineHeight: 1.3 },
    styles: {
      title: { fontSize: 15, bold: true, margin: [0, 4, 0, 4] },
      section: { fontSize: 13, bold: true },
    },
    content,
    footer: (currentPage, pageCount) => ({
      text: `${currentPage} / ${pageCount}`,
      alignment: 'center',
      fontSize: 8,
      margin: [0, 10, 0, 0],
    }),
  };
}

function docxParagraph(text, options = {}) {
  return new Paragraph({
    alignment: options.alignment,
    heading: options.heading,
    spacing: { after: options.after === undefined ? 100 : options.after },
    children: [new TextRun({ text: String(text), bold: options.bold || false, size: options.size || 22 })],
  });
}

function createDocxDocument(exam, questions, matrices, part) {
  const header = exam.header || {};
  const children = [
    docxParagraph(header.schoolName || 'TRƯỜNG: ........................................................', { alignment: AlignmentType.CENTER }),
    docxParagraph(documentTitle(exam), { alignment: AlignmentType.CENTER, heading: HeadingLevel.HEADING_1, bold: true, size: 30 }),
    docxParagraph(`Học kỳ ${exam.semester} · Năm học ${exam.school_year} · Thời gian: ${exam.duration_minutes} phút`, { alignment: AlignmentType.CENTER }),
  ];

  if (part === 'paper') {
    children.push(docxParagraph(`Họ và tên: ${header.studentName || '........................................'}    Lớp: ${header.className || '.............'}`));
    children.push(docxParagraph('Điểm: ....................    Nhận xét: ........................................................................'));
    let lastStimulus = '';
    questions.forEach((question) => {
      if (question.stimulus && question.stimulus !== lastStimulus) {
        children.push(docxParagraph(question.stimulus));
        lastStimulus = question.stimulus;
      }
      children.push(docxParagraph(`${question.sequence_number}. ${question.prompt} (${Number(question.points)} điểm)`, { bold: true }));
      for (const choice of question.choices || []) {
        children.push(docxParagraph(`${choice.key}. ${choice.text}`));
      }
      if (question.question_type !== 'multiple_choice') {
        children.push(docxParagraph('........................................................................................'));
      }
    });
  } else if (part === 'answers') {
    children.push(docxParagraph('ĐÁP ÁN VÀ THANG ĐIỂM', { heading: HeadingLevel.HEADING_2, bold: true }));
    questions.forEach((question) => {
      children.push(docxParagraph(`${question.sequence_number}. ${question.correct_answer ?? 'Giáo viên chấm theo thang điểm.'} (${Number(question.points)} điểm)`, { bold: true }));
      if (question.explanation) children.push(docxParagraph(question.explanation));
      if (question.rubric && Object.keys(question.rubric).length) {
        children.push(docxParagraph(`Thang điểm: ${JSON.stringify(question.rubric)}`));
      }
    });
  } else {
    children.push(docxParagraph('MA TRẬN ĐỀ', { heading: HeadingLevel.HEADING_2, bold: true }));
    const rows = [
      ['Chủ đề', 'Mức độ', 'Số câu', 'Điểm'],
      ...matrices.map((row) => [row.topic_name, row.difficulty_level, String(row.question_count), Number(row.points).toFixed(2)]),
    ].map((row) => new TableRow({
      children: row.map((text) => new TableCell({ children: [docxParagraph(text, { bold: row[0] === 'Chủ đề' })] })),
    }));
    children.push(new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE } }));
  }

  return new Document({
    creator: 'Ngân hàng đề Tiểu học',
    title: documentTitle(exam),
    description: 'Đề Tiểu học',
    sections: [{ properties: {}, children }],
  });
}

async function exportDocument(exam, questions, matrices, format, part) {
  if (format === 'pdf') {
    return pdfmake.createPdf(createPdfDefinition(exam, questions, matrices, part)).getBuffer();
  }
  if (format === 'docx') {
    return Packer.toBuffer(createDocxDocument(exam, questions, matrices, part));
  }
  throw new Error('Định dạng xuất không được hỗ trợ.');
}

module.exports = {
  createDocxDocument,
  createPdfDefinition,
  exportDocument,
};
