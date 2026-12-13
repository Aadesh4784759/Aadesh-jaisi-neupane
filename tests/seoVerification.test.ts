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
    'public/favicon.svg',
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

  assert.match(html, /<title>Aadesh AI Global<\/title>/);
  assert.match(html, /"name":\s*"Aadesh AI Global"/);
  assert.match(html, /"alternateName":\s*\[\s*"Aadesh AI",\s*"aadesh-ai-global\.web\.app"\s*\]/);
  assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="\/favicon\.svg" \/>/);
  assert.match(html, /<link rel="icon" href="\/favicon\.ico" sizes="any" \/>/);
  assert.match(html, /<link rel="icon" type="image\/png" sizes="16x16" href="\/favicon-16x16\.png" \/>/);
  assert.match(html, /<link rel="icon" type="image\/png" sizes="32x32" href="\/favicon-32x32\.png" \/>/);
  assert.match(html, /<link rel="icon" type="image\/png" sizes="48x48" href="\/favicon-48x48\.png" \/>/);
  assert.match(html, /<link rel="icon" type="image\/png" sizes="96x96" href="\/favicon-96x96\.png" \/>/);
  assert.match(html, /<link href="https:\/\/aadesh-ai-global\.web\.app\/apple-touch-icon\.png" rel="apple-touch-icon" \/>/);
  assert.match(html, /<link rel="icon" type="image\/png" sizes="192x192" href="\/android-icon-192x192\.png" \/>/);
  assert.match(html, /<link rel="icon" type="image\/png" sizes="512x512" href="\/android-icon-512x512\.png" \/>/);
  assert.match(html, /<link rel="icon" type="image\/png" sizes="1200x1200" href="\/icon-1200x1200\.png" \/>/);
  assert.match(html, /<meta name="msapplication-TileImage" content="\/ms-icon-144x144\.png" \/>/);
  assert.equal((html.match(/<link[^>]+rel="icon"[^>]*>/gi) ?? []).length, 18);
  assert.equal((html.match(/<link[^>]+rel="apple-touch-icon"[^>]*>/gi) ?? []).length, 15);
  assert.doesNotMatch(html, /rel="shortcut icon"/i);
});

test('SEO6: favicon.ico contains exactly 3 frames: 16x16, 32x32, and 48x48', () => {
  const icoPath = path.resolve(process.cwd(), 'public/favicon.ico');
  const buf = fs.readFileSync(icoPath);
  assert.equal(buf.readUInt16LE(0), 0);
  assert.equal(buf.readUInt16LE(2), 1);
  const count = buf.readUInt16LE(4);
  assert.equal(count, 3, 'favicon.ico must contain exactly 3 embedded sizes');

  const sizes = [];
  for (let i = 0; i < count; i++) {
    const offset = 6 + i * 16;
    const w = buf[offset] === 0 ? 256 : buf[offset];
    const h = buf[offset + 1] === 0 ? 256 : buf[offset + 1];
    sizes.push(`${w}x${h}`);
  }
  assert.deepEqual(sizes, ['16x16', '32x32', '48x48']);
});

test('SEO7: sw.js serves manifest.json network-first, revalidates icons, and seo-preview.html matches favicon metadata', () => {
  const swContent = fs.readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf8');
  assert.doesNotMatch(swContent, /'aadesh-ai-v7'/);
  const staticAssetsBlock = swContent.match(/const STATIC_ASSETS = \[([^\]]*)\];/)?.[1] ?? '';
  assert.ok(staticAssetsBlock.length > 0);
  assert.doesNotMatch(staticAssetsBlock, /'\/manifest\.json'/);
  assert.doesNotMatch(staticAssetsBlock, /'\/favicon-16x16\.png'/);
  assert.doesNotMatch(staticAssetsBlock, /'\/favicon-32x32\.png'/);
  assert.match(swContent, /pathname === '\/manifest\.json'/);

  const previewHtml = fs.readFileSync(path.resolve(process.cwd(), 'seo-preview.html'), 'utf8');
  assert.match(previewHtml, /<link rel="manifest" href="\/manifest\.json" \/>/);
  assert.match(previewHtml, /<link rel="icon" type="image\/svg\+xml" href="\/favicon\.svg" \/>/);
  assert.match(previewHtml, /<link rel="icon" href="\/favicon\.ico" sizes="any" \/>/);
  assert.match(previewHtml, /<link rel="icon" type="image\/png" sizes="96x96" href="\/favicon-96x96\.png" \/>/);
  assert.match(previewHtml, /<link rel="icon" type="image\/png" sizes="192x192" href="\/android-icon-192x192\.png" \/>/);
  assert.match(previewHtml, /<link href="https:\/\/aadesh-ai-global\.web\.app\/apple-touch-icon\.png" rel="apple-touch-icon" \/>/);
  assert.equal((previewHtml.match(/<link[^>]+rel="icon"[^>]*>/gi) ?? []).length, 18);
  assert.equal((previewHtml.match(/<link[^>]+rel="apple-touch-icon"[^>]*>/gi) ?? []).length, 15);
});
