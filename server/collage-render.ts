import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
 * Extracts the page JPEGs from a PDF produced by {@link renderCollagePdf}.
 * Each page is a single DCT image XObject, so previews can be shown as plain
 * images in Telegram WebViews that have no built-in PDF viewer.
 */
export function extractCollagePages(pdf: Buffer): Buffer[] {
  const pages: Buffer[] = [];
  const marker = Buffer.from('/Subtype /Image', 'latin1');
  let index = 0;
  while ((index = pdf.indexOf(marker, index)) !== -1) {
    const dictEnd = pdf.indexOf('>>', index, 'latin1');
    if (dictEnd === -1) break;
    const length = /\/Length (\d+)/.exec(pdf.subarray(index, dictEnd).toString('latin1'));
    const streamStart = pdf.indexOf('stream\n', dictEnd, 'latin1');
    if (!length || streamStart === -1) break;
    const start = streamStart + 'stream\n'.length;
    const end = start + Number(length[1]);
    if (end > pdf.length || pdf[start] !== 0xff || pdf[start + 1] !== 0xd8) break;
    pages.push(pdf.subarray(start, end));
    index = end;
  }
  return pages;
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

/** Creates a print-ready 300-DPI PDF: one exact 100×150 mm page per approved photo. */
export function renderCollagePdf(cards: CollageCardInput[], outputPath: string) {
  if (!cards.length) throw new Error('COLLAGE_EMPTY');
  mkdirSync(dirname(outputPath), { recursive: true });
  const temp = resolve(tmpdir(), `chokuda-pdf-${process.pid}-${Date.now()}`);
  mkdirSync(temp, { recursive: true });
  try {
    const svgPaths = cards.map((card, index) => {
      const svgPath = resolve(temp, `card-${index + 1}.svg`);
      writeFileSync(svgPath, makeCard(card), 'utf8');
      return svgPath;
    });
    // Render the supplied SVG artwork to lossless WebP first. Only after every
    // page exists do we decode those WebP files for PDF image embedding.
    execFileSync(convertPath, [
      '-background', '#FFF8EE', '-density', '300', ...svgPaths,
      '-resize', '1181x1772!', '-units', 'PixelsPerInch', '-density', '300',
      '-colorspace', 'sRGB', '-type', 'TrueColor', '-define', 'webp:lossless=true',
      resolve(temp, 'page-%d.webp'),
    ], { stdio: 'pipe', timeout: 120_000, maxBuffer: 16 * 1024 * 1024 });
    const webpPaths = cards.map((card, index) => {
      const webpPath = resolve(temp, `page-${index}.webp`);
      if (!existsSync(webpPath)) throw new Error(`COLLAGE_CARD_RENDER_FAILED:${card.day}`);
      return webpPath;
    });
    execFileSync(convertPath, [
      ...webpPaths, '-units', 'PixelsPerInch', '-density', '300',
      '-colorspace', 'sRGB', '-type', 'TrueColor', '-quality', '100',
      resolve(temp, 'page-%d.jpg'),
    ], { stdio: 'pipe', timeout: 120_000, maxBuffer: 16 * 1024 * 1024 });
    const jpegs = cards.map((card, index) => {
      const jpgPath = resolve(temp, `page-${index}.jpg`);
      if (!existsSync(jpgPath)) throw new Error(`COLLAGE_CARD_PDF_DECODE_FAILED:${card.day}`);
      return readFileSync(jpgPath);
    });
    const pdf = makePdf(jpegs);
    const verifiedPages = extractCollagePages(pdf);
    if (verifiedPages.length !== cards.length) throw new Error(`COLLAGE_PDF_VALIDATION_FAILED:${verifiedPages.length}/${cards.length}`);
    writeFileSync(outputPath, pdf);
    const savedPdf = readFileSync(outputPath);
    if (!savedPdf.subarray(0, 8).toString('ascii').startsWith('%PDF-1.')) throw new Error('COLLAGE_PDF_FILE_INVALID');
    return { pages: verifiedPages.length, bytes: savedPdf.length };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
