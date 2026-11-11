import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export type CollageCardInput = {
  cityId: 'rostov' | 'krasnodar';
  photoPath: string;
  taskTitle: string;
  day: number;
  date: string;
};

const projectRoot = resolve(process.env.PROJECT_ROOT ?? process.cwd());
const templateRoot = resolve(projectRoot, 'server/templates/collage');
const assetRoot = resolve(projectRoot, 'assets/collage');
const chromiumPath = process.env.CHROMIUM_PATH ?? '/usr/bin/chromium';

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

function fontData(fileName: string) {
  const path = resolve(projectRoot, 'public/fonts', fileName);
  if (!existsSync(path)) throw new Error(`COLLAGE_FONT_NOT_FOUND:${fileName}`);
  return readFileSync(path).toString('base64');
}

function makeCard(input: CollageCardInput) {
  const templatePath = resolve(templateRoot, `${input.cityId}.svg`);
  if (!existsSync(templatePath)) throw new Error(`COLLAGE_TEMPLATE_NOT_FOUND:${input.cityId}`);
  const logoPath = resolve(assetRoot, `chokuda-${input.cityId}.png`);
  if (!existsSync(logoPath)) throw new Error(`COLLAGE_LOGO_NOT_FOUND:${input.cityId}`);

  let svg = readFileSync(templatePath, 'utf8');
  const photo = readFileSync(input.photoPath).toString('base64');
  const logo = readFileSync(logoPath).toString('base64');
  const photoHref = `data:${mimeFor(input.photoPath)};base64,${photo}`;
  const logoHref = `data:image/png;base64,${logo}`;
  svg = svg.replaceAll('{{PHOTO_HREF}}', photoHref).replaceAll('{PHOTO_HREF}', photoHref)
    .replaceAll('{{LOGO_HREF}}', logoHref).replaceAll('{LOGO_HREF}', logoHref)
    .replace(/visibility="hidden"/g, 'visibility="visible"');
  svg = replaceText(svg, 'day-label', `АДВЕНТ ДЕНЬ ${String(input.day).padStart(2, '0')}`);
  svg = replaceText(svg, 'task', input.taskTitle.trim());
  svg = replaceText(svg, 'date', input.date);

  const estimatedWidth = [...input.taskTitle.trim()].reduce((sum, char) => sum + (/[MWШЩЖФЫЮ]/i.test(char) ? 0.72 : /[ilI.,' ]/.test(char) ? 0.28 : 0.53), 0) * 43;
  if (estimatedWidth > 865) {
    const taskTag = /<text\\b(?=[^>]*\\bid=["']task["'])[^>]*>/i;
    svg = svg.replace(taskTag, (tag) => `${tag.replace(/font-size="43"/, 'font-size="38"')} textLength="850" lengthAdjust="spacingAndGlyphs"`);
  }
  return svg;
}

function htmlDocument(svg: string) {
  const unbounded = fontData('unbounded-cyrillic.ttf');
  const manrope = fontData('manrope-cyrillic.ttf');
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<style>
@font-face { font-family: Unbounded; src: url(data:font/ttf;base64,${unbounded}) format('truetype'); font-weight: 700 900; }
@font-face { font-family: Manrope; src: url(data:font/ttf;base64,${manrope}) format('truetype'); font-weight: 400 900; }
@page { size: 100mm 150mm; margin: 0; }
html, body { width: 100mm; height: 150mm; margin: 0; padding: 0; overflow: hidden; }
body { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
svg { display: block; width: 100mm; height: 150mm; }
</style>
</head>
<body>${svg}</body>
</html>`;
}

/**
 * Renders the approved SVG artwork in headless Chromium's browser print engine.
 * The official city logo is embedded as an original PNG layer from the supplied PSD;
 * it is never reconstructed from text or passed through an SVG-to-PDF converter.
 */
export function renderCollagePdf(cards: CollageCardInput[], outputPath: string) {
  if (!cards.length) throw new Error('COLLAGE_EMPTY');
  if (!existsSync(chromiumPath)) throw new Error(`CHROMIUM_NOT_FOUND:${chromiumPath}`);
  mkdirSync(dirname(outputPath), { recursive: true });
  const temp = mkdtempSync(resolve(tmpdir(), 'chokuda-chromium-'));
  const assembledPath = resolve(dirname(outputPath), `.${process.pid}-${Date.now()}.collage.tmp.pdf`);
  try {
    const pagePdfs = cards.map((card, index) => {
      const htmlPath = resolve(temp, `card-${index + 1}.html`);
      const pdfPath = resolve(temp, `page-${index + 1}.pdf`);
      const profilePath = resolve(temp, `profile-${index + 1}`);
      writeFileSync(htmlPath, htmlDocument(makeCard(card)), 'utf8');
      execFileSync(chromiumPath, [
        '--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
        '--disable-extensions', '--disable-background-networking', '--disable-sync',
        '--no-first-run', '--no-default-browser-check', '--no-pdf-header-footer',
        `--user-data-dir=${profilePath}`, `--print-to-pdf=${pdfPath}`,
        pathToFileURL(htmlPath).href,
      ], { stdio: 'pipe', timeout: 120_000, maxBuffer: 16 * 1024 * 1024 });
      if (!existsSync(pdfPath) || readFileSync(pdfPath).subarray(0, 5).toString('ascii') !== '%PDF-') {
        throw new Error(`COLLAGE_CHROMIUM_PAGE_FAILED:${card.day}`);
      }
      const pageInfo = execFileSync('pdfinfo', [pdfPath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 });
      const pageCount = Number(/^Pages:\\s+(\\d+)/m.exec(pageInfo)?.[1] ?? 0);
      const size = /^Page size:\\s+([\\d.]+) x ([\\d.]+) pts/m.exec(pageInfo);
      const width = size ? Number(size[1]) : 0;
      const height = size ? Number(size[2]) : 0;
      if (pageCount !== 1 || Math.abs(width - 283.465) > 1 || Math.abs(height - 425.197) > 1) {
        throw new Error(`COLLAGE_PAGE_SIZE_INVALID:${card.day}:${pageCount}:${width}x${height}`);
      }
      return pdfPath;
    });

    execFileSync('pdfunite', [...pagePdfs, assembledPath], {
      stdio: 'pipe', timeout: 120_000, maxBuffer: 16 * 1024 * 1024,
    });
    const savedPdf = readFileSync(assembledPath);
    if (savedPdf.subarray(0, 5).toString('ascii') !== '%PDF-') throw new Error('COLLAGE_PDF_FILE_INVALID');
    const info = execFileSync('pdfinfo', [assembledPath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 });
    const pages = Number(/^Pages:\\s+(\\d+)/m.exec(info)?.[1] ?? 0);
    const size = /^Page size:\\s+([\\d.]+) x ([\\d.]+) pts/m.exec(info);
    const width = size ? Number(size[1]) : 0;
    const height = size ? Number(size[2]) : 0;
    if (pages !== cards.length || Math.abs(width - 283.465) > 1 || Math.abs(height - 425.197) > 1) {
      throw new Error(`COLLAGE_PDF_VALIDATION_FAILED:${pages}/${cards.length}:${width}x${height}`);
    }
    renameSync(assembledPath, outputPath);
    return { pages, bytes: savedPdf.length };
  } finally {
    rmSync(assembledPath, { force: true });
    rmSync(temp, { recursive: true, force: true });
  }
}

/** Rasterizes the delivered PDF only for Telegram/admin previews. */
export function extractCollagePages(pdf: Buffer): Buffer[] {
  const temp = mkdtempSync(resolve(tmpdir(), 'chokuda-preview-'));
  try {
    const pdfPath = resolve(temp, 'collage.pdf');
    const prefix = resolve(temp, 'page');
    writeFileSync(pdfPath, pdf);
    const info = execFileSync('pdfinfo', [pdfPath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 });
    const pageCount = Number(/^Pages:\\s+(\\d+)/m.exec(info)?.[1] ?? 0);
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
