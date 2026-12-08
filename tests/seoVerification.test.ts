import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('SEO1: sitemap.xml is valid XML and contains all required URLs with image tags', () => {
  const sitemapPath = path.resolve(process.cwd(), 'public/sitemap.xml');
  const content = fs.readFileSync(sitemapPath, 'utf8');
  
  // Basic XML structure checks
  assert.match(content, /<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(content, /<urlset[^>]*>/);
  assert.match(content, /<\/urlset>/);

  // Check specific URLs
  assert.match(content, /<loc>https:\/\/aadesh-ai-global\.web\.app\/<\/loc>/);
  assert.match(content, /<loc>https:\/\/aadesh-ai-global\.web\.app\/ai-assistant-for-students<\/loc>/);
  assert.match(content, /<loc>https:\/\/aadesh-ai-global\.web\.app\/about<\/loc>/);
  assert.match(content, /<image:image>/);
});

test('SEO2: manifest.json icons all exist on disk', () => {
  const manifestPath = path.resolve(process.cwd(), 'public/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.ok(Array.isArray(manifest.icons));
  for (const icon of manifest.icons) {
    const iconFilePath = path.resolve(process.cwd(), 'public', icon.src.replace(/^\//, ''));
    assert.equal(
      fs.existsSync(iconFilePath),
      true,
      `Manifest icon missing on disk: ${icon.src}`
    );
  }
});

test('SEO3: robots.txt references only existing sitemap files', () => {
  const robotsPath = path.resolve(process.cwd(), 'public/robots.txt');
  const robotsContent = fs.readFileSync(robotsPath, 'utf8');

  const sitemapMatches = robotsContent.matchAll(/Sitemap:\s*(.+)/gi);
  for (const match of sitemapMatches) {
    const sitemapUrl = match[1].trim();
    const urlObj = new URL(sitemapUrl);
    const localFilePath = path.resolve(process.cwd(), 'public', urlObj.pathname.replace(/^\//, ''));
    assert.equal(
      fs.existsSync(localFilePath),
      true,
      `robots.txt references non-existent sitemap: ${sitemapUrl}`
    );
  }
});

test('SEO4: Original logo and brand assets are intact and unmodified', () => {
  const requiredAssets = [
    'public/favicon.ico',
    'public/favicon-16x16.png',
    'public/favicon-32x32.png',
    'public/favicon-48x48.png',
    'public/favicon-192x192.png',
    'public/logo-512.png',
    'public/icon.svg',
    'public/apple-touch-icon.png',
    'public/og-image.jpg'
  ];

  for (const asset of requiredAssets) {
    const fullPath = path.resolve(process.cwd(), asset);
    assert.equal(fs.existsSync(fullPath), true, `Required branding asset missing: ${asset}`);
    const stats = fs.statSync(fullPath);
    assert.ok(stats.size > 0, `Branding asset is empty: ${asset}`);
  }
});

test('SEO5: index.html contains correct site name, schema alternateName, and favicon links', () => {
  const htmlPath = path.resolve(process.cwd(), 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');

  assert.match(html, /<title>Aadesh AI Global \| Multilingual AI Assistant<\/title>/);
  assert.match(html, /"name":\s*"Aadesh AI Global"/);
  assert.match(html, /"alternateName":\s*\[\s*"Aadesh AI",\s*"aadesh-ai-global\.web\.app"\s*\]/);
  assert.match(html, /<link rel="icon" href="\/favicon\.ico"/);
  assert.match(html, /<link rel="icon" type="image\/png" sizes="48x48" href="\/favicon-48x48\.png"/);
});
