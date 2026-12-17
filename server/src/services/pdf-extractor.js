const { createCanvas } = require('@napi-rs/canvas');
const { createWorker } = require('tesseract.js');

const MAX_PDF_PAGES = 30;
const MAX_EXTRACTED_CHARACTERS = 60000;

async function extractPdfText(buffer, options = {}) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const document = await pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    isEvalSupported: false,
  }).promise;

  if (document.numPages > MAX_PDF_PAGES) {
    await document.destroy();
    throw new Error(`PDF có ${document.numPages} trang; hiện chỉ nhận tối đa ${MAX_PDF_PAGES} trang mỗi lần.`);
  }

  const extractedPages = [];
  const pagesNeedingOcr = [];
  try {
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const textContent = await page.getTextContent();
      const pageText = textContent.items
        .filter((item) => typeof item.str === 'string')
        .map((item) => item.str)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      extractedPages.push({ pageNumber, text: pageText });
      if (pageText.length < 35) pagesNeedingOcr.push(pageNumber);
    }
  } finally {
    await document.destroy();
  }

  if (pagesNeedingOcr.length > 0) {
    const worker = await createWorker('vie+eng', 1, {
      logger: () => {},
      cachePath: options.cachePath,
    });
    try {
      const ocrPdf = await pdfjs.getDocument({
        data: new Uint8Array(buffer),
        useSystemFonts: true,
        isEvalSupported: false,
      }).promise;
      for (const pageNumber of pagesNeedingOcr) {
        const page = await ocrPdf.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        const context = canvas.getContext('2d');
        await page.render({ canvasContext: context, viewport }).promise;
        const image = canvas.toBuffer('image/png');
        const result = await worker.recognize(image);
        extractedPages[pageNumber - 1].text = result.data.text.trim();
      }
      await ocrPdf.destroy();
    } finally {
      await worker.terminate();
    }
  }

  const text = extractedPages
    .map((page) => `--- Trang ${page.pageNumber} ---\n${page.text}`)
    .join('\n\n')
    .slice(0, MAX_EXTRACTED_CHARACTERS);
  if (text.replace(/--- Trang \d+ ---/g, '').trim().length < 40) {
    throw new Error('Không trích xuất được đủ nội dung đọc được từ PDF.');
  }
  return { text, pageCount: document.numPages, ocrPageCount: pagesNeedingOcr.length };
}

module.exports = { extractPdfText, MAX_PDF_PAGES, MAX_EXTRACTED_CHARACTERS };
