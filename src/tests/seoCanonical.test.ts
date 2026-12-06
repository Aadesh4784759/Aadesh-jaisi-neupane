import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('index.html has approved title, description, canonical, Open Graph, Twitter, favicons, and WebSite JSON-LD without duplicates', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');

  const expectedTitle = 'Aadesh AI Global | Multilingual AI Assistant';
  const expectedDesc =
    'Meet Aadesh AI Global, your multilingual AI assistant for learning, writing, creativity and everyday tasks. One AI. Endless Possibilities.';

  const titles = html.match(/<title>([\s\S]*?)<\/title>/gi) ?? [];
  assert.equal(titles.length, 1);
  assert.ok(titles[0].includes(expectedTitle));

  const descriptions = html.match(/<meta\s+name=["']description["'][^>]*>/gi) ?? [];
  assert.equal(descriptions.length, 1);
  assert.ok(descriptions[0].includes(`content="${expectedDesc}"`));

  const canonicalMatches = html.match(/<link\s+rel=["']canonical["'][^>]*>/gi) ?? [];
  assert.equal(canonicalMatches.length, 1);
  assert.ok(canonicalMatches[0].includes('href="https://aadesh-ai-global.web.app/"'));
  assert.ok(!canonicalMatches[0].includes('firebaseapp.com'));

  const ogSiteNames = html.match(/<meta\s+property=["']og:site_name["'][^>]*>/gi) ?? [];
  assert.equal(ogSiteNames.length, 1);
  assert.ok(ogSiteNames[0].includes('content="Aadesh AI Global"'));

  const ogTitles = html.match(/<meta\s+property=["']og:title["'][^>]*>/gi) ?? [];
  assert.equal(ogTitles.length, 1);
  assert.ok(ogTitles[0].includes(`content="${expectedTitle}"`));

  const ogDescriptions = html.match(/<meta\s+property=["']og:description["'][^>]*>/gi) ?? [];
  assert.equal(ogDescriptions.length, 1);
  assert.ok(ogDescriptions[0].includes(`content="${expectedDesc}"`));

  const ogUrls = html.match(/<meta\s+property=["']og:url["'][^>]*>/gi) ?? [];
  assert.equal(ogUrls.length, 1);
  assert.ok(ogUrls[0].includes('content="https://aadesh-ai-global.web.app/"'));

  const ogTypes = html.match(/<meta\s+property=["']og:type["'][^>]*>/gi) ?? [];
  assert.equal(ogTypes.length, 1);
  assert.ok(ogTypes[0].includes('content="website"'));

  const twitterTitles = html.match(/<meta\s+name=["']twitter:title["'][^>]*>/gi) ?? [];
  assert.equal(twitterTitles.length, 1);
  assert.ok(twitterTitles[0].includes(`content="${expectedTitle}"`));

  const twitterDescriptions = html.match(/<meta\s+name=["']twitter:description["'][^>]*>/gi) ?? [];
  assert.equal(twitterDescriptions.length, 1);
  assert.ok(twitterDescriptions[0].includes(`content="${expectedDesc}"`));

  const ogImages = html.match(/<meta\s+property=["']og:image["'][^>]*>/gi) ?? [];
  assert.equal(ogImages.length, 1);
  assert.ok(ogImages[0].includes('content="https://aadesh-ai-global.web.app/og-image.jpg"'));

  const twitterImages = html.match(/<meta\s+name=["']twitter:image["'][^>]*>/gi) ?? [];
  assert.equal(twitterImages.length, 1);
  assert.ok(twitterImages[0].includes('content="https://aadesh-ai-global.web.app/og-image.jpg"'));

  assert.ok(fs.existsSync(path.resolve(process.cwd(), 'public/og-image.jpg')));

  assert.ok(html.includes('<link rel="icon" href="/favicon.ico" sizes="any" />'));
  assert.ok(html.includes('<link rel="icon" type="image/svg+xml" href="/icon.svg" />'));

  const ldJsonBlocks = [...html.matchAll(/<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  assert.equal(ldJsonBlocks.length, 1);
  const jsonLd = JSON.parse(ldJsonBlocks[0][1]);
  assert.equal(jsonLd['@context'], 'https://schema.org');
  assert.equal(jsonLd['@type'], 'WebSite');
  assert.equal(jsonLd.name, 'Aadesh AI Global');
  assert.equal(jsonLd.alternateName, 'Aadesh AI');
  assert.equal(jsonLd.url, 'https://aadesh-ai-global.web.app/');
  assert.equal(jsonLd.creator?.['@type'], 'Person');
  assert.equal(jsonLd.creator?.name, 'Aadesh Jaisi');
  assert.equal(jsonLd.aggregateRating, undefined);
});

test('public/sitemap.xml, public/sitemap.txt, and public/robots.txt remain unchanged and aligned', () => {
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

test('MandatoryAuthGate displays public brand heading and subtitle while keeping auth mandatory', () => {
  const authGate = fs.readFileSync(path.resolve(process.cwd(), 'src/components/MandatoryAuthGate.tsx'), 'utf-8');
  assert.ok(authGate.includes('Aadesh AI <span className="text-gradient">Global</span>'));
  assert.ok(
    authGate.includes(
      'One AI. Endless Possibilities. Your multilingual AI assistant for learning, writing, creativity and everyday tasks.'
    )
  );
  assert.ok(authGate.includes('Verified account required'));
});
