import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';

export type CollageCardInput = {
  cityId: 'rostov' | 'krasnodar';
  photoPath: string;
  taskTitle: string;
  day: number;
  date: string;
};

const projectRoot = resolve(process.env.PROJECT_ROOT ?? process.cwd());
const templateRoot = resolve(projectRoot, 'server/templates/collage');
// On Windows, `convert.exe` is a built-in disk utility, not ImageMagick.
// ImageMagick's Windows entry point is `magick`; Linux packages expose `convert`.
const convertPath = process.env.IMAGEMAGICK_CONVERT_PATH ?? process.env.IMAGEMAGICK_CONVERT ?? (process.platform === 'win32' ? 'magick' : 'convert');
const PAGE_WIDTH_PT = 100 * 72 / 25.4;
const PAGE_HEIGHT_PT = 150 * 72 / 25.4;

function escapeXml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
}

function mimeFor(filePath: string) {
  const ext = filePath.toLowerCase().split('.').pop();
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  return 'image/jpeg';
}

function replaceText(svg: string, id: string, text: string) {
  const pattern = new RegExp(`(<text\\b(?=[^>]*\\bid=["']${id}["'])[^>]*>)[\\s\\S]*?(<\\/text>)`, 'i');
  if (!pattern.test(svg)) throw new Error(`COLLAGE_TEMPLATE_FIELD_MISSING:${id}`);
  return svg.replace(pattern, (_match, openTag, closeTag) => `${openTag}${escapeXml(text)}${closeTag}`);
}

function makeCard(input: CollageCardInput) {
  const templatePath = resolve(templateRoot, `${input.cityId}.svg`);
  if (!existsSync(templatePath)) throw new Error(`COLLAGE_TEMPLATE_NOT_FOUND:${input.cityId}`);
  let svg = readFileSync(templatePath, 'utf8');
  const photo = readFileSync(input.photoPath).toString('base64');
  const photoHref = `data:${mimeFor(input.photoPath)};base64,${photo}`;
  svg = svg.replace(/href="\{\{?PHOTO_HREF\}?\}"/g, `href="${photoHref}"`)
    .replace(/xlink:href="\{\{?PHOTO_HREF\}?\}"/g, `xlink:href="${photoHref}"`)
    .replace(/visibility="hidden"/g, 'visibility="visible"');
  svg = replaceText(svg, 'day-label', `АДВЕНТ ДЕНЬ ${String(input.day).padStart(2, '0')}`);
  svg = replaceText(svg, 'task', input.taskTitle.trim());
  svg = replaceText(svg, 'date', input.date);

  // Prevent long task captions from being clipped by the right edge of the print layout.
  const estimatedWidth = [...input.taskTitle.trim()].reduce((sum, char) => sum + (/[MWШЩЖФЫЮ]/i.test(char) ? 0.72 : /[ilI.,' ]/.test(char) ? 0.28 : 0.53), 0) * 43;
  if (estimatedWidth > 865) {
    const taskTag = /<text\b(?=[^>]*\bid=["']task["'])[^>]*>/i;
    svg = svg.replace(taskTag, (tag) => `${tag.replace(/font-size="43"/, 'font-size="38"')} textLength="850" lengthAdjust="spacingAndGlyphs"`);
  }
  // Keep each city's original snowflake coordinates from its SVG template.
  return svg;
}

/**
 * Rasterizes PDF pages only for Telegram/admin previews. The delivered PDF remains
 * vector-based; this JPEG conversion is never fed back into the print artifact.
 */
export function extractCollagePages(pdf: Buffer): Buffer[] {
  const temp = mkdtempSync(resolve(tmpdir(), 'chokuda-preview-'));
  try {
    const pdfPath = resolve(temp, 'collage.pdf');
    const prefix = resolve(temp, 'page');
    writeFileSync(pdfPath, pdf);
    const info = execFileSync('pdfinfo', [pdfPath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 });
    const pageCount = Number(/^Pages:\s+(\d+)/m.exec(info)?.[1] ?? 0);
    if (!Number.isSafeInteger(pageCount) || pageCount < 1) throw new Error('COLLAGE_PDF_PAGE_COUNT_INVALID');
    execFileSync('pdftoppm', ['-jpeg', '-r', '150', '-jpegopt', 'quality=94', '-f', '1', '-l', String(pageCount), pdfPath, prefix], {
      stdio: 'pipe', timeout: 120_000, maxBuffer: 16 * 1024 * 1024,
    });
    return Array.from({ length: pageCount }, (_, index) => {
      const pagePath = resolve(temp, `page-${index + 1}.jpg`);
      if (!existsSync(pagePath)) throw new Error(`COLLAGE_PREVIEW_RENDER_FAILED:${index + 1}`);
      return readFileSync(pagePath);
    });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function makePdf(jpegs: Buffer[]) {
  const objects: Buffer[] = [];
  const add = (value: string | Buffer) => { objects.push(Buffer.isBuffer(value) ? value : Buffer.from(value, 'binary')); return objects.length; };
  const catalogId = add('<< /Type /Catalog /Pages 2 0 R >>');
  const pageIds: number[] = [];
  const kids: string[] = [];
  // Reserve the pages tree before appending page resources.
  const pagesId = add('');
  for (const jpeg of jpegs) {
    const imageId = add(Buffer.concat([
      Buffer.from(`<< /Type /XObject /Subtype /Image /Width 1181 /Height 1772 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, 'binary'),
      jpeg,
      Buffer.from('\nendstream', 'binary'),
    ]));
    const content = Buffer.from(`q ${PAGE_WIDTH_PT.toFixed(4)} 0 0 ${PAGE_HEIGHT_PT.toFixed(4)} 0 0 cm /Im0 Do Q`, 'ascii');
    const contentId = add(Buffer.concat([
      Buffer.from(`<< /Length ${content.length} >>\nstream\n`, 'binary'), content, Buffer.from('\nendstream', 'binary'),
    ]));
    const pageId = add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_WIDTH_PT.toFixed(4)} ${PAGE_HEIGHT_PT.toFixed(4)}] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    pageIds.push(pageId);
    kids.push(`${pageId} 0 R`);
  }
  objects[pagesId - 1] = Buffer.from(`<< /Type /Pages /Count ${pageIds.length} /Kids [${kids.join(' ')}] >>`, 'binary');

  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n%âãÏÓ\n', 'binary')];
  const offsets = [0];
  let length = chunks[0].length;
  objects.forEach((object, index) => {
    offsets.push(length);
    const wrapped = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`, 'binary'), object, Buffer.from('\nendobj\n', 'binary')]);
    chunks.push(wrapped);
    length += wrapped.length;
  });
  const xrefOffset = length;
  const xref = [`xref\n0 ${objects.length + 1}\n`, '0000000000 65535 f \n', ...offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)].join('');
  chunks.push(Buffer.from(xref, 'binary'));
  chunks.push(Buffer.from(`trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`, 'binary'));
  return Buffer.concat(chunks);
}

/** Creates a print-ready vector PDF: SVG text/artwork stay vector; source photos stay embedded at original resolution. */
export function renderCollagePdf(cards: CollageCardInput[], outputPath: string) {
  if (!cards.length) throw new Error('COLLAGE_EMPTY');
  mkdirSync(dirname(outputPath), { recursive: true });
  const temp = resolve(tmpdir(), `chokuda-pdf-${process.pid}-${Date.now()}`);
  mkdirSync(temp, { recursive: true });
  try {
    const pagePdfs = cards.map((card, index) => {
      const svgPath = resolve(temp, `card-${index + 1}.svg`);
      const pdfPath = resolve(temp, `page-${index + 1}.pdf`);
      writeFileSync(svgPath, makeCard(card), 'utf8');
      // librsvg/Cairo converts SVG primitives and text to PDF vectors while
      // preserving the embedded original photo as an image XObject.
      execFileSync('rsvg-convert', ['--format=pdf', '--output', pdfPath, svgPath], {
        stdio: 'pipe', timeout: 120_000, maxBuffer: 16 * 1024 * 1024,
      });
      if (!existsSync(pdfPath) || readFileSync(pdfPath).subarray(0, 5).toString('ascii') !== '%PDF-') {
        throw new Error(`COLLAGE_VECTOR_PAGE_FAILED:${card.day}`);
      }
      return pdfPath;
    });
    execFileSync('pdfunite', [...pagePdfs, outputPath], {
      stdio: 'pipe', timeout: 120_000, maxBuffer: 16 * 1024 * 1024,
    });
    const savedPdf = readFileSync(outputPath);
    if (!savedPdf.subarray(0, 5).toString('ascii').startsWith('%PDF-')) throw new Error('COLLAGE_PDF_FILE_INVALID');
    const info = execFileSync('pdfinfo', [outputPath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 });
    const pages = Number(/^Pages:\s+(\d+)/m.exec(info)?.[1] ?? 0);
    if (pages !== cards.length) throw new Error(`COLLAGE_PDF_VALIDATION_FAILED:${pages}/${cards.length}`);
    return { pages, bytes: savedPdf.length };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
