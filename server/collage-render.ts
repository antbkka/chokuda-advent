import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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
    rmSync(assembledPath, { force: true });
    rmSync(temp, { recursive: true, force: true });
  }
}

/** Creates a print-ready vector PDF: SVG text/artwork stay vector; source photos stay embedded at original resolution. */
export function renderCollagePdf(cards: CollageCardInput[], outputPath: string) {
  if (!cards.length) throw new Error('COLLAGE_EMPTY');
  mkdirSync(dirname(outputPath), { recursive: true });
  const temp = resolve(tmpdir(), `chokuda-pdf-${process.pid}-${Date.now()}`);
  const assembledPath = resolve(dirname(outputPath), `.${process.pid}-${Date.now()}.collage.tmp.pdf`);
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
    // Assemble and validate in the temporary directory first. Never leave a
    // truncated/invalid PDF at the final path if pdfunite or validation fails.
    // Keep the temporary final artifact beside outputPath so rename stays on
    // the same filesystem (the data volume may not share /tmp's device).
    execFileSync('pdfunite', [...pagePdfs, assembledPath], {
      stdio: 'pipe', timeout: 120_000, maxBuffer: 16 * 1024 * 1024,
    });
    const savedPdf = readFileSync(assembledPath);
    if (!savedPdf.subarray(0, 5).toString('ascii').startsWith('%PDF-')) throw new Error('COLLAGE_PDF_FILE_INVALID');
    const info = execFileSync('pdfinfo', [assembledPath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 });
    const pages = Number(/^Pages:\s+(\d+)/m.exec(info)?.[1] ?? 0);
    if (pages !== cards.length) throw new Error(`COLLAGE_PDF_VALIDATION_FAILED:${pages}/${cards.length}`);
    renameSync(assembledPath, outputPath);
    return { pages, bytes: savedPdf.length };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
