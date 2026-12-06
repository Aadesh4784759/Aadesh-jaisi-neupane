import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('index.html declares exactly one canonical link and og:url pointing to primary .web.app URL', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
  const canonicalMatches = html.match(/<link\s+rel=["']canonical["'][^>]*>/gi) ?? [];
  const ogUrlMatches = html.match(/<meta\s+property=["']og:url["'][^>]*>/gi) ?? [];

  assert.equal(canonicalMatches.length, 1);
  assert.ok(canonicalMatches[0].includes('href="https://aadesh-ai-global.web.app/"'));
  assert.ok(!canonicalMatches[0].includes('firebaseapp.com'));

  assert.equal(ogUrlMatches.length, 1);
  assert.ok(ogUrlMatches[0].includes('content="https://aadesh-ai-global.web.app/"'));
  assert.ok(!ogUrlMatches[0].includes('firebaseapp.com'));
});

test('public/sitemap.xml, public/sitemap.txt, and public/robots.txt align with primary canonical URL', () => {
  const sitemapXml = fs.readFileSync(path.resolve(process.cwd(), 'public/sitemap.xml'), 'utf-8');
  const sitemapTxt = fs.readFileSync(path.resolve(process.cwd(), 'public/sitemap.txt'), 'utf-8');
  const robots = fs.readFileSync(path.resolve(process.cwd(), 'public/robots.txt'), 'utf-8');

  assert.ok(sitemapXml.includes('<loc>https://aadesh-ai-global.web.app/</loc>'));
  assert.ok(!sitemapXml.includes('firebaseapp.com'));
  assert.equal(sitemapTxt.trim(), 'https://aadesh-ai-global.web.app/');
  assert.ok(robots.includes('Sitemap: https://aadesh-ai-global.web.app/sitemap.xml'));
  assert.ok(robots.includes('Sitemap: https://aadesh-ai-global.web.app/sitemap.txt'));
  assert.ok(!robots.includes('firebaseapp.com'));
});
