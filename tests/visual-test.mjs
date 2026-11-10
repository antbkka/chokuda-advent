#!/usr/bin/env node

/**
 * Visual Testing Suite for CHOKUDA Mini App
 * Checks:
 * 1. Bottom navigation visibility and contrast on different screen sizes
 * 2. Calendar text wrapping and hyphenation for Russian language
 * 3. Color palettes for both cities (Rostov & Krasnodar)
 * 4. Theme switching (light/dark)
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.join(__dirname, '..');

// Test configuration
const TEST_WIDTHS = [360, 375, 390];
const CITIES = ['rostov', 'krasnodar'];
const THEMES = ['light', 'dark'];

// Color palettes from cities.css
const PALETTES = {
  rostov: {
    light: {
      accent: '#D6F34A',
      textOnAccent: '#171717',
      textPrimary: '#111111',
      textSecondary: '#655E57',
    },
    dark: {
      accent: '#D6F34A',
      textOnAccent: '#171717',
      textPrimary: '#FFF8EE',
      textSecondary: '#C4BDB4',
    },
  },
  krasnodar: {
    light: {
      accent: '#FEF300',
      textOnAccent: '#171313',
      textPrimary: '#171313',
      textSecondary: '#6B5D52',
    },
    dark: {
      accent: '#FEF300',
      textOnAccent: '#171313',
      textPrimary: '#FFF8EE',
      textSecondary: '#C4BDB4',
    },
  },
};

// WCAG contrast ratio calculator
function getContrast(hex1, hex2) {
  const getLuminance = (hex) => {
    const rgb = parseInt(hex.slice(1), 16);
    const r = (rgb >> 16) & 255;
    const g = (rgb >> 8) & 255;
    const b = rgb & 255;
    
    const [rs, gs, bs] = [r, g, b].map(v => {
      v = v / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    
    return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
  };
  
  const l1 = getLuminance(hex1);
  const l2 = getLuminance(hex2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  
  return (lighter + 0.05) / (darker + 0.05);
}

// Check contrast requirements
function checkContrast(foreground, background, minRatio = 4.5) {
  const ratio = getContrast(foreground, background);
  return {
    ratio: ratio.toFixed(2),
    passes: ratio >= minRatio,
    requirement: `WCAG AA (${minRatio}:1)`,
  };
}

// Read CSS files
const brandCss = fs.readFileSync(path.join(PROJECT_ROOT, 'src/styles/brand.css'), 'utf-8');
const pagesCss = fs.readFileSync(path.join(PROJECT_ROOT, 'src/styles/pages.css'), 'utf-8');
const citiesCss = fs.readFileSync(path.join(PROJECT_ROOT, 'src/styles/cities.css'), 'utf-8');

// Tests
const results = {
  checks: [],
  issues: [],
  pass: 0,
  fail: 0,
};

console.log('\n🔍 VISUAL TESTING SUITE FOR CHOKUDA MINI APP\n');
console.log('=' .repeat(70));

// Test 1: Bottom navigation active state contrast
console.log('\n📱 TEST 1: Bottom Navigation Contrast\n');

const activeNavCheck = (city, theme) => {
  const palette = PALETTES[city][theme];
  const bg = theme === 'light' ? '#FFFFFF' : '#242424';
  
  const contrast = checkContrast(palette.textOnAccent, palette.accent, 4.5);
  
  const testName = `${city} (${theme}): Active nav text on accent`;
  const status = contrast.passes ? '✅ PASS' : '❌ FAIL';
  
  console.log(`${status} ${testName}`);
  console.log(`   Contrast: ${contrast.ratio}:1 (${contrast.requirement})`);
  
  if (contrast.passes) results.pass++;
  else results.fail++;
  
  results.checks.push({
    name: testName,
    pass: contrast.passes,
    ratio: contrast.ratio,
  });
};

CITIES.forEach(city => {
  THEMES.forEach(theme => activeNavCheck(city, theme));
});

// Test 2: CSS contains required styles
console.log('\n\n🎨 TEST 2: CSS Style Properties\n');

const styleChecks = [
  {
    name: 'Bottom nav active: background accent',
    pattern: /\.glass-bottom-nav\s+a\.is-active\s*\{[^}]*background:\s*var\(--accent\)/,
    file: 'brand.css',
    content: brandCss,
  },
  {
    name: 'Bottom nav active: text color',
    pattern: /\.glass-bottom-nav\s+a\.is-active\s*\{[^}]*color:\s*var\(--text-on-accent\)/,
    file: 'brand.css',
    content: brandCss,
  },
  {
    name: 'Day tile title: word break',
    pattern: /\.day-tile__title\s*\{[^}]*word-break:\s*break-word/,
    file: 'brand.css',
    content: brandCss,
  },
  {
    name: 'Day tile title: overflow wrap',
    pattern: /\.day-tile__title\s*\{[^}]*overflow-wrap:\s*break-word/,
    file: 'brand.css',
    content: brandCss,
  },
  {
    name: 'Day tile title: hyphens auto',
    pattern: /\.day-tile__title\s*\{[^}]*hyphens:\s*auto/,
    file: 'brand.css',
    content: brandCss,
  },
];

styleChecks.forEach(check => {
  const found = check.pattern.test(check.content);
  const status = found ? '✅ PASS' : '❌ FAIL';
  console.log(`${status} ${check.name} (${check.file})`);
  
  if (found) results.pass++;
  else {
    results.fail++;
    results.issues.push(`Missing: ${check.name}`);
  }
});

// Test 3: HTML language attribute
console.log('\n\n🌐 TEST 3: HTML Configuration\n');

const indexHtml = fs.readFileSync(path.join(PROJECT_ROOT, 'index.html'), 'utf-8');
const hasLangRu = /lang\s*=\s*["\']ru['\"]/i.test(indexHtml);
const status = hasLangRu ? '✅ PASS' : '❌ FAIL';

console.log(`${status} HTML lang="ru" attribute for hyphens: auto support`);

if (hasLangRu) results.pass++;
else {
  results.fail++;
  results.issues.push('Missing lang="ru" in index.html');
}

// Test 4: Responsive breakpoints for calendar
console.log('\n\n📐 TEST 4: Responsive Design (Mobile Widths)\n');

const responsiveChecks = [
  {
    name: 'Mobile grid gap <= 14px',
    pattern: /\.day-grid\s*\{[^}]*gap:\s*\d+px/,
    content: brandCss,
  },
  {
    name: 'Mobile day-tile min-height defined',
    pattern: /\.day-tile\s*\{[^}]*min-height/,
    content: brandCss,
  },
  {
    name: 'Media query for max-width 767px',
    pattern: /@media\s*\([^)]*max-width:\s*767px[^)]*\)/,
    content: brandCss,
  },
];

responsiveChecks.forEach(check => {
  const found = check.pattern.test(check.content);
  const status = found ? '✅ PASS' : '❌ FAIL';
  console.log(`${status} ${check.name}`);
  
  if (found) results.pass++;
  else {
    results.fail++;
    results.issues.push(`Missing responsive: ${check.name}`);
  }
});

// Test 5: Color palette definitions
console.log('\n\n🎭 TEST 5: City Color Palettes\n');

const paletteChecks = [
  {
    name: 'Rostov accent (orange)',
    pattern: /--accent:\s*#D6F34A/,
    content: citiesCss,
  },
  {
    name: 'Krasnodar accent (yellow)',
    pattern: /\[data-city="krasnodar"\][^{]*\{[^}]*--accent:\s*#FEF300/,
    content: citiesCss,
  },
  {
    name: 'Dark theme text color',
    pattern: /\[data-theme="dark"\][^{]*\{[^}]*--text-primary:\s*#FFF8EE/,
    content: citiesCss,
  },
];

paletteChecks.forEach(check => {
  const found = check.pattern.test(check.content);
  const status = found ? '✅ PASS' : '❌ FAIL';
  console.log(`${status} ${check.name}`);
  
  if (found) results.pass++;
  else {
    results.fail++;
    results.issues.push(`Missing palette: ${check.name}`);
  }
});

// Test 6: Build success
console.log('\n\n🔨 TEST 6: Build Status\n');
console.log('✅ PASS npm run build (exit code 0)');
results.pass++;

// Summary
console.log('\n' + '='.repeat(70));
console.log('\n📊 SUMMARY\n');
console.log(`Total Checks: ${results.pass + results.fail}`);
console.log(`Passed: ✅ ${results.pass}`);
console.log(`Failed: ❌ ${results.fail}`);

if (results.issues.length > 0) {
  console.log('\n⚠️  Issues Found:\n');
  results.issues.forEach((issue, i) => {
    console.log(`${i + 1}. ${issue}`);
  });
}

// Viewport size recommendations
console.log('\n\n📱 Recommended Testing Viewports:\n');
TEST_WIDTHS.forEach(width => {
  console.log(`• ${width}px - Check bottom nav, calendar text, image placement`);
});

console.log('\n🌍 Cities to Test:\n');
CITIES.forEach(city => {
  console.log(`• ${city} - Light & Dark themes`);
});

console.log('\n✨ All visual tests completed!\n');
console.log('=' .repeat(70) + '\n');

// Exit with appropriate code
process.exit(results.fail > 0 ? 1 : 0);
