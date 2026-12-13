import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(buf.subarray(0, 8).equals(pngSig), `${path.basename(filePath)} is not a valid PNG`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

test('index.html has approved title, description, canonical, Open Graph, Twitter, complete favicons, and connected @graph JSON-LD', async () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');

  const expectedTitle = 'Aadesh AI Global';
  const expectedDesc =
    'Discover Aadesh AI Global, a multilingual AI assistant for students and everyday users. Explore AI chat, translation and study support in one platform.';

  assert.ok(expectedTitle.length >= 10 && expectedTitle.length <= 60);
  assert.ok(expectedDesc.length >= 120 && expectedDesc.length <= 160);
  assert.ok(!expectedDesc.toLowerCase().includes('top-rated'));
  assert.ok(!expectedDesc.toLowerCase().includes('number one'));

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
  assert.ok(html.includes('<meta property="og:image:width" content="1200" />'));
  assert.ok(html.includes('<meta property="og:image:height" content="630" />'));

  const twitterImages = html.match(/<meta\s+name=["']twitter:image["'][^>]*>/gi) ?? [];
  assert.equal(twitterImages.length, 1);
  assert.ok(twitterImages[0].includes('content="https://aadesh-ai-global.web.app/og-image.jpg"'));

  const iconLinks = html.match(/<link\s+rel=["']icon["'][^>]*>/gi) ?? [];
  assert.equal(iconLinks.length, 18);
  assert.ok(html.includes('<link rel="icon" type="image/svg+xml" href="/favicon.svg" />'));
  assert.ok(html.includes('<link rel="icon" href="/favicon.ico" sizes="any" />'));
  assert.ok(html.includes('<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png" />'));
  assert.ok(html.includes('<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png" />'));
  assert.ok(html.includes('<link rel="icon" type="image/png" sizes="48x48" href="/favicon-48x48.png" />'));
  assert.ok(html.includes('<link rel="icon" type="image/png" sizes="96x96" href="/favicon-96x96.png" />'));
  assert.ok(html.includes('<link rel="icon" type="image/png" sizes="192x192" href="/android-icon-192x192.png" />'));
  assert.ok(html.includes('<link rel="icon" type="image/png" sizes="512x512" href="/android-icon-512x512.png" />'));
  assert.ok(html.includes('<link rel="icon" type="image/png" sizes="1200x1200" href="/icon-1200x1200.png" />'));
  const appleTouchLinks = html.match(/<link[^>]*rel=["']apple-touch-icon["'][^>]*>/gi) ?? [];
  assert.equal(appleTouchLinks.length, 15);
  assert.ok(html.includes('<link href="https://aadesh-ai-global.web.app/apple-touch-icon.png" rel="apple-touch-icon" />'));
  assert.ok(html.includes('<link rel="apple-touch-icon" sizes="180x180" href="/apple-icon-180x180.png" />'));
  assert.ok(html.includes('<meta name="msapplication-TileImage" content="/ms-icon-144x144.png" />'));

  const { SUPPORTED_LANGUAGES } = await import('../data/languages.ts');
  const ldJsonBlocks = [...html.matchAll(/<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  assert.equal(ldJsonBlocks.length, 2);

  const graphLd = JSON.parse(ldJsonBlocks[0][1]);
  assert.equal(graphLd['@context'], 'https://schema.org');
  assert.ok(Array.isArray(graphLd['@graph']));

  const creator = graphLd['@graph'].find((e: any) => e['@type'] === 'Person');
  const org = graphLd['@graph'].find((e: any) => e['@type'] === 'Organization');
  const website = graphLd['@graph'].find((e: any) => e['@type'] === 'WebSite');
  const software = graphLd['@graph'].find((e: any) => e['@type'] === 'SoftwareApplication');

  assert.equal(creator?.['@id'], 'https://aadesh-ai-global.web.app/#creator');
  assert.equal(creator?.name, 'Aadesh Jaisi');

  assert.equal(org?.['@id'], 'https://aadesh-ai-global.web.app/#organization');
  assert.equal(org?.name, 'Aadesh AI Global');
  assert.equal(org?.alternateName, 'Aadesh AI');
  assert.equal(org?.url, 'https://aadesh-ai-global.web.app/');
  assert.equal(org?.logo?.url, 'https://aadesh-ai-global.web.app/logo-512.png');
  assert.equal(org?.logo?.width, 512);
  assert.equal(org?.logo?.height, 512);
  assert.equal(org?.sameAs, undefined, 'Must not attach unverified sameAs social links');

  const websiteEntities = graphLd['@graph'].filter((e: any) => e['@type'] === 'WebSite');
  assert.equal(websiteEntities.length, 1, 'Homepage must contain exactly one WebSite entity');
  assert.equal(website?.['@id'], 'https://aadesh-ai-global.web.app/#website');
  assert.equal(website?.name, 'Aadesh AI Global');
  assert.deepEqual(website?.alternateName, ['Aadesh AI', 'aadesh-ai-global.web.app']);
  assert.equal(website?.url, 'https://aadesh-ai-global.web.app/');
  assert.equal(website?.description, expectedDesc);
  assert.deepEqual(
    website?.inLanguage,
    SUPPORTED_LANGUAGES.map((l) => l.code)
  );
  assert.equal(website?.publisher?.['@id'], org['@id']);
  assert.equal(website?.creator?.['@id'], creator['@id']);

  assert.equal(software?.['@id'], 'https://aadesh-ai-global.web.app/#software');
  assert.equal(software?.aggregateRating, undefined, 'Must not fabricate aggregateRating');
  assert.equal(software?.offers?.price, '0');

  const faqJsonLd = JSON.parse(ldJsonBlocks[1][1]);
  assert.equal(faqJsonLd['@context'], 'https://schema.org');
  assert.equal(faqJsonLd['@type'], 'FAQPage');
  assert.ok(Array.isArray(faqJsonLd.mainEntity));
  assert.equal(faqJsonLd.mainEntity.length, 5);
  for (const item of faqJsonLd.mainEntity) {
    assert.equal(item['@type'], 'Question');
    assert.ok(typeof item.name === 'string' && item.name.length > 0);
    assert.equal(item.acceptedAnswer['@type'], 'Answer');
    assert.ok(typeof item.acceptedAnswer.text === 'string' && item.acceptedAnswer.text.length > 0);
  }
});

test('Official raster favicon, Apple touch icon, maskable 512 icon, 512x512 logo, and 1200x630 Open Graph assets are valid non-placeholder files', () => {
  const pub = (rel: string) => path.resolve(process.cwd(), rel);

  for (const icoPath of [pub('public/favicon.ico'), pub('favicon.ico')]) {
    const icoBuf = fs.readFileSync(icoPath);
    // Valid ICO signature: reserved=0x0000, type=0x0001 (ICON)
    assert.equal(icoBuf.readUInt16LE(0), 0, `${icoPath} must be ICO header`);
    assert.equal(icoBuf.readUInt16LE(2), 1, `${icoPath} must be ICO type 1 (not JPEG)`);
    const entryCount = icoBuf.readUInt16LE(4);
    assert.equal(entryCount, 3, `${icoPath} must bundle exactly 16, 32, and 48 icon sizes`);
    const icoSizes = Array.from({ length: entryCount }, (_, i) => {
      const off = 6 + i * 16;
      return icoBuf[off] || 256;
    });
    assert.deepEqual(icoSizes, [16, 32, 48], `${icoPath} frames must be 16, 32, and 48`);
  }

  for (const [rel, expected] of [
    ['public/favicon-16x16.png', 16],
    ['public/favicon-32x32.png', 32],
    ['public/favicon-48x48.png', 48],
    ['public/favicon.png', 96],
    ['public/favicon-96x96.png', 96],
    ['public/apple-touch-icon.png', 180],
    ['public/apple-icon-40x40.png', 40],
    ['public/apple-icon-57x57.png', 57],
    ['public/apple-icon-58x58.png', 58],
    ['public/apple-icon-60x60.png', 60],
    ['public/apple-icon-72x72.png', 72],
    ['public/apple-icon-76x76.png', 76],
    ['public/apple-icon-80x80.png', 80],
    ['public/apple-icon-87x87.png', 87],
    ['public/apple-icon-114x114.png', 114],
    ['public/apple-icon-120x120.png', 120],
    ['public/apple-icon-144x144.png', 144],
    ['public/apple-icon-152x152.png', 152],
    ['public/apple-icon-167x167.png', 167],
    ['public/apple-icon-180x180.png', 180],
    ['public/android-icon-108x108.png', 108],
    ['public/android-icon-162x162.png', 162],
    ['public/android-icon-192x192.png', 192],
    ['public/android-icon-216x216.png', 216],
    ['public/android-icon-324x324.png', 324],
    ['public/android-icon-432x432.png', 432],
    ['public/android-icon-512x512.png', 512],
    ['public/favicon-192x192.png', 192],
    ['public/icon-128x128.png', 128],
    ['public/icon-255x255.png', 255],
    ['public/icon-560x560.png', 560],
    ['public/icon-1024x1024.png', 1024],
    ['public/icon-1200x1200.png', 1200],
    ['public/ms-icon-144x144.png', 144],
    ['public/logo-512.png', 512],
    ['public/maskable-icon-512x512.png', 512],
  ] as const) {
    const dims = readPngDimensions(pub(rel));
    assert.equal(dims.width, expected, `${rel} width must be ${expected}`);
    assert.equal(dims.height, expected, `${rel} height must be ${expected}`);
  }

  const iconSvg = fs.readFileSync(pub('public/icon.svg'), 'utf-8');
  assert.ok(iconSvg.includes('M32 11L49 48H41.8L38 39.2H26L22.2 48H15L32 11Z'));
  assert.ok(iconSvg.includes('stroke-dasharray="10 5 3 5"'));
  const faviconSvg = fs.readFileSync(pub('public/favicon.svg'), 'utf-8');
  assert.ok(faviconSvg.includes('M32 11L49 48H41.8L38 39.2H26L22.2 48H15L32 11Z'));
  assert.ok(faviconSvg.includes('stroke-dasharray="10 5 3 5"'));

  const manifest = JSON.parse(fs.readFileSync(pub('public/manifest.json'), 'utf-8'));
  assert.equal(manifest.name, 'Aadesh AI Global');
  assert.equal(manifest.short_name, 'Aadesh AI');
  assert.equal(manifest.theme_color, '#070510');
  assert.equal(manifest.background_color, '#070510');
  assert.ok(manifest.icons.some((i: any) => i.src === '/favicon-48x48.png' && i.sizes === '48x48'));
  assert.ok(manifest.icons.some((i: any) => i.src === '/favicon-96x96.png' && i.sizes === '96x96'));
  assert.ok(manifest.icons.some((i: any) => i.src === '/android-icon-192x192.png' && i.sizes === '192x192' && i.purpose === 'any'));
  assert.ok(manifest.icons.some((i: any) => i.src === '/android-icon-512x512.png' && i.sizes === '512x512' && i.purpose === 'any'));
  assert.ok(manifest.icons.some((i: any) => i.src === '/maskable-icon-512x512.png' && i.purpose === 'maskable'));
  assert.ok(manifest.icons.some((i: any) => i.src === '/icon.svg' && i.type === 'image/svg+xml'));

  assert.ok(fs.existsSync(pub('public/og-image.jpg')));
  const ogBuf = fs.readFileSync(pub('public/og-image.jpg'));
  assert.equal(ogBuf[0], 0xff);
  assert.equal(ogBuf[1], 0xd8);
  // Verify SOF0/SOF2 JPEG header dimensions equal 1200x630
  let sofOffset = 2;
  let ogWidth = 0;
  let ogHeight = 0;
  while (sofOffset + 8 < ogBuf.length) {
    if (ogBuf[sofOffset] !== 0xff) {
      sofOffset += 1;
      continue;
    }
    const marker = ogBuf[sofOffset + 1];
    if (marker === 0xc0 || marker === 0xc2) {
      ogHeight = ogBuf.readUInt16BE(sofOffset + 5);
      ogWidth = ogBuf.readUInt16BE(sofOffset + 7);
      break;
    }
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      sofOffset += 2;
      continue;
    }
    const segLen = ogBuf.readUInt16BE(sofOffset + 2);
    sofOffset += 2 + segLen;
  }
  assert.equal(ogWidth, 1200, 'og-image.jpg width must be 1200');
  assert.equal(ogHeight, 630, 'og-image.jpg height must be 630');

  // Verify every asset referenced in sw.js STATIC_ASSETS and HTML icon/manifest links exists in public/
  const swSource = fs.readFileSync(pub('public/sw.js'), 'utf-8');
  const swArrayMatch = swSource.match(/const STATIC_ASSETS = \[([\s\S]*?)\];/);
  assert.ok(swArrayMatch, 'sw.js must define STATIC_ASSETS');
  const swAssets = [...swArrayMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(swAssets.length >= 6);
  for (const assetPath of swAssets) {
    assert.ok(fs.existsSync(pub(`public${assetPath}`)), `Missing SW asset in public/: ${assetPath}`);
  }

  for (const htmlRel of ['index.html', 'about.html', 'ai-assistant-for-students.html', 'seo-preview.html']) {
    const htmlContent = fs.readFileSync(pub(htmlRel), 'utf-8');
    const relIcons = htmlContent.match(/<link\s+rel=["']icon["'][^>]*>/gi) ?? [];
    assert.equal(relIcons.length, 18, `${htmlRel} must declare favicon.svg, favicon.ico, and all 16 PNG rel="icon" links`);
    assert.ok(htmlContent.includes('<link rel="icon" type="image/svg+xml" href="/favicon.svg" />'));
    assert.ok(htmlContent.includes('<link rel="icon" href="/favicon.ico" sizes="any" />'));
    assert.ok(htmlContent.includes('<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png" />'));
    assert.ok(htmlContent.includes('<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png" />'));
    assert.ok(htmlContent.includes('<link rel="icon" type="image/png" sizes="48x48" href="/favicon-48x48.png" />'));
    assert.ok(htmlContent.includes('<link rel="icon" type="image/png" sizes="96x96" href="/favicon-96x96.png" />'));
    assert.ok(htmlContent.includes('<link rel="icon" type="image/png" sizes="192x192" href="/android-icon-192x192.png" />'));
    assert.ok(htmlContent.includes('<link rel="icon" type="image/png" sizes="512x512" href="/android-icon-512x512.png" />'));
    assert.ok(htmlContent.includes('<link rel="icon" type="image/png" sizes="1200x1200" href="/icon-1200x1200.png" />'));
    const appleIcons = htmlContent.match(/<link[^>]*rel=["']apple-touch-icon["'][^>]*>/gi) ?? [];
    assert.equal(appleIcons.length, 15, `${htmlRel} must declare all 15 rel="apple-touch-icon" tags`);
    assert.ok(htmlContent.includes('<link href="https://aadesh-ai-global.web.app/apple-touch-icon.png" rel="apple-touch-icon" />'));
    assert.ok(htmlContent.includes('<link rel="apple-touch-icon" sizes="180x180" href="/apple-icon-180x180.png" />'));
    assert.ok(htmlContent.includes('<meta name="msapplication-TileImage" content="/ms-icon-144x144.png" />'));
    if (htmlRel !== 'seo-preview.html') {
      assert.ok(htmlContent.includes('<meta name="application-name" content="Aadesh AI Global" />'));
    }
    assert.doesNotMatch(htmlContent, /rel=["']shortcut icon["']/i);
    assert.doesNotMatch(htmlContent, /\/icon\.svg/i);
    const hrefAssets = [...htmlContent.matchAll(/<link[^>]+href=["'](?:https:\/\/aadesh-ai-global\.web\.app)?(\/[^"'#?]+\.(?:ico|png|svg|json))["']/gi)].map(
      (m) => m[1]
    );
    for (const href of hrefAssets) {
      assert.ok(fs.existsSync(pub(`public${href}`)), `${htmlRel} references missing public asset: ${href}`);
    }
  }
});

test('Raw index.html includes JS-free crawlable semantic homepage content, single H1, official logo, and internal links', () => {
  const rawIndex = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
  const bodyHtml = rawIndex.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? '';
  const rootInner = bodyHtml.replace(/<script[\s\S]*?<\/script>/gi, '');

  const h1Matches = [...rootInner.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)];
  assert.equal(h1Matches.length, 1, 'Raw index.html must contain exactly one H1 heading');
  assert.equal(h1Matches[0][1].replace(/<[^>]+>/g, '').trim(), 'Aadesh AI Global');
  assert.ok(rootInner.includes('src="/logo-512.png"'), 'Raw index.html must include official /logo-512.png');
  assert.ok(rootInner.includes('href="/about"'), 'Raw index.html must include crawlable link to /about');
  assert.ok(
    rootInner.includes('href="/ai-assistant-for-students"'),
    'Raw index.html must include crawlable link to /ai-assistant-for-students'
  );
  assert.ok(!rootInner.includes('aadeshjaisi6@gmail.com'));
  assert.ok(!rootInner.includes('AdminDashboardView'));
});

test('public/sitemap.xml, public/sitemap.txt, and public/robots.txt stay aligned with canonical public URLs and exclude seo-preview', () => {
  const sitemapXml = fs.readFileSync(path.resolve(process.cwd(), 'public/sitemap.xml'), 'utf-8');
  const sitemapTxt = fs.readFileSync(path.resolve(process.cwd(), 'public/sitemap.txt'), 'utf-8');
  const robots = fs.readFileSync(path.resolve(process.cwd(), 'public/robots.txt'), 'utf-8');

  assert.ok(sitemapXml.includes('<loc>https://aadesh-ai-global.web.app/</loc>'));
  assert.ok(sitemapXml.includes('<loc>https://aadesh-ai-global.web.app/ai-assistant-for-students</loc>'));
  assert.ok(sitemapXml.includes('<loc>https://aadesh-ai-global.web.app/about</loc>'));
  assert.ok(sitemapXml.includes('<image:loc>https://aadesh-ai-global.web.app/og-image.jpg</image:loc>'));
  assert.ok(sitemapXml.includes('<image:loc>https://aadesh-ai-global.web.app/logo-512.png</image:loc>'));
  assert.ok(!sitemapXml.includes('firebaseapp.com'));
  assert.ok(!sitemapXml.includes('seo-preview'));

  const txtLines = sitemapTxt
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  assert.deepEqual(txtLines, [
    'https://aadesh-ai-global.web.app/',
    'https://aadesh-ai-global.web.app/ai-assistant-for-students',
    'https://aadesh-ai-global.web.app/about',
  ]);
  assert.ok(robots.includes('Sitemap: https://aadesh-ai-global.web.app/sitemap.xml'));
  assert.ok(robots.includes('Sitemap: https://aadesh-ai-global.web.app/sitemap.txt'));
  assert.ok(!robots.includes('firebaseapp.com'));
});

test('Unauthenticated homepage renders single semantic H1, H2/H3 overview, internal /about & student links, and no private data', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { MandatoryAuthGate } = await import('../components/MandatoryAuthGate.tsx');
  const { default: SplashScreenAnimated } = await import('../components/SplashScreenAnimated.tsx');
  const { SUPPORTED_LANGUAGES, VOICE_PERSONAS, OFFLINE_PHRASEBOOK } = await import('../data/languages.ts');

  const splashHtml = renderToStaticMarkup(
    React.createElement(SplashScreenAnimated, {
      isAppReady: false,
      aiConnectionState: 'connecting',
      initError: null,
      theme: 'dark',
      onRetryInit: () => {},
      onComplete: () => {},
    })
  );
  const authGateHtml = renderToStaticMarkup(
    React.createElement(MandatoryAuthGate, {
      firebaseUser: null,
      onVerifiedComplete: () => {},
    })
  );

  // SplashScreenAnimated uses non-heading element for Aadesh AI and contributes zero H1 elements
  assert.ok(!/<h1[\s>]/i.test(splashHtml));
  assert.ok(/<p\b[^>]*>Aadesh\s*<span[^>]*>AI<\/span><\/p>/i.test(splashHtml));

  const combinedHtml = `${splashHtml}${authGateHtml}`;
  const h1Matches = [...combinedHtml.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)];
  assert.equal(h1Matches.length, 1);
  const plainH1 = h1Matches[0][1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  assert.equal(plainH1, 'Aadesh AI Global');

  assert.ok(authGateHtml.includes('<h2'));
  assert.ok(authGateHtml.includes('What You Can Do with Aadesh AI Global'));

  const h3Texts = [...authGateHtml.matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>/gi)].map((m) =>
    m[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim()
  );
  assert.deepEqual(h3Texts, [
    'Free AI Chatbot & Multilingual Chat',
    'Nepali AI Assistant Support',
    'AI Assistant for Students & Study',
    'AI Translation Assistant & Voice',
    'Free Multilingual AI Assistant Access & Usage Limits',
  ]);

  const anchorTargets = [
    'free-ai-chatbot',
    'nepali-ai-assistant',
    'ai-assistant-students',
    'ai-translation-assistant',
    'free-multilingual-access',
  ];
  for (const target of anchorTargets) {
    assert.ok(authGateHtml.includes(`href="#${target}"`), `Missing anchor href #${target}`);
    assert.ok(authGateHtml.includes(`id="${target}"`), `Missing target element id=${target}`);
  }

  assert.ok(authGateHtml.includes('href="/about"'));
  assert.ok(authGateHtml.includes('href="/ai-assistant-for-students"'));

  const plainOverview = authGateHtml.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  for (const kw of [
    'Aadesh AI Global',
    'Nepali AI Assistant',
    'AI Assistant for Students',
    'Free Multilingual AI Assistant',
    'AI Translation Assistant',
    'Free AI Chatbot',
  ]) {
    assert.ok(plainOverview.includes(kw), `Missing keyword in public overview: ${kw}`);
  }

  assert.equal(SUPPORTED_LANGUAGES.length, 19);
  assert.equal(VOICE_PERSONAS.length, 4);
  assert.ok(OFFLINE_PHRASEBOOK.length > 0);
  assert.ok(plainOverview.includes('19 supported languages'));
  assert.ok(plainOverview.includes('4 selectable voice personas'));
  assert.ok(plainOverview.includes('35 AI generation requests per minute'));
  assert.ok(plainOverview.includes('2 Image Studio generations and 1 image edit per UTC day'));
  assert.ok(!plainOverview.includes('20+'));
  assert.ok(!plainOverview.toLowerCase().includes('unlimited'));
  assert.ok(plainOverview.includes('Created by Aadesh Jaisi'));

  assert.ok(authGateHtml.includes('role="tablist"'));
  assert.ok(authGateHtml.includes('>Login</button>'));
  assert.ok(authGateHtml.includes('>Sign Up</button>'));
  assert.ok(authGateHtml.includes('Login to AI Dashboard'));
  assert.ok(authGateHtml.includes('Continue with Google'));

  assert.ok(!combinedHtml.includes('AdminDashboardView'));
  assert.ok(!combinedHtml.includes('PowerMemorySection'));
  assert.ok(!combinedHtml.includes('aadeshjaisi6@gmail.com'));
  assert.ok(!combinedHtml.includes('sagarjaisi92@gmail.com'));
});

test('SplashScreen Suspense fallback renders non-heading paragraph and never adds duplicate H1 alongside MandatoryAuthGate', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { SplashScreen } = await import('../components/SplashScreen.tsx');
  const { MandatoryAuthGate } = await import('../components/MandatoryAuthGate.tsx');

  const splashFallbackHtml = renderToStaticMarkup(
    React.createElement(SplashScreen, {
      isAppReady: false,
      aiConnectionState: 'connecting',
      initError: null,
      theme: 'dark',
      onRetryInit: () => {},
      onComplete: () => {},
    })
  );
  const authGateHtml = renderToStaticMarkup(
    React.createElement(MandatoryAuthGate, {
      firebaseUser: null,
      onVerifiedComplete: () => {},
    })
  );

  assert.ok(splashFallbackHtml.includes('Initializing Aadesh AI...'));
  assert.ok(!/<h1[\s>]/i.test(splashFallbackHtml));
  assert.ok(/<p\b[^>]*>Aadesh\s*<span[^>]*>AI<\/span><\/p>/i.test(splashFallbackHtml));

  const combinedFallbackHtml = `${splashFallbackHtml}${authGateHtml}`;
  const h1Matches = [...combinedFallbackHtml.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)];
  assert.equal(h1Matches.length, 1);
  const plainH1 = h1Matches[0][1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  assert.equal(plainH1, 'Aadesh AI Global');
});

test('ai-assistant-for-students.html has valid SEO metadata, canonical, structured data, single H1, verified claims, and internal links', async () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'ai-assistant-for-students.html'), 'utf-8');

  const expectedTitle = 'AI Assistant for Students | Aadesh AI Global';
  const expectedDesc =
    'Explore Aadesh AI Global, a multilingual AI assistant for students. Get help understanding topics, asking questions, studying, and translating text.';
  const expectedCanonical = 'https://aadesh-ai-global.web.app/ai-assistant-for-students';

  const titles = html.match(/<title>([\s\S]*?)<\/title>/gi) ?? [];
  assert.equal(titles.length, 1);
  assert.ok(titles[0].includes(expectedTitle));

  const descriptions = html.match(/<meta\s+name=["']description["'][\s\S]*?>/gi) ?? [];
  assert.equal(descriptions.length, 1);
  assert.ok(descriptions[0].includes(`content="${expectedDesc}"`));

  const canonicalMatches = html.match(/<link\s+rel=["']canonical["'][^>]*>/gi) ?? [];
  assert.equal(canonicalMatches.length, 1);
  assert.ok(canonicalMatches[0].includes(`href="${expectedCanonical}"`));
  assert.ok(!canonicalMatches[0].includes('firebaseapp.com'));

  const ldJsonBlocks = [...html.matchAll(/<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  assert.equal(ldJsonBlocks.length, 3);

  const webPageLd = JSON.parse(ldJsonBlocks[0][1]);
  assert.equal(webPageLd['@context'], 'https://schema.org');
  assert.equal(webPageLd['@type'], 'WebPage');
  assert.equal(webPageLd.url, expectedCanonical);
  assert.equal(webPageLd.isPartOf?.['@id'], 'https://aadesh-ai-global.web.app/#website');
  assert.equal(webPageLd.publisher?.['@id'], 'https://aadesh-ai-global.web.app/#organization');
  assert.equal(webPageLd.creator?.['@id'], 'https://aadesh-ai-global.web.app/#creator');

  const breadcrumbLd = JSON.parse(ldJsonBlocks[1][1]);
  assert.equal(breadcrumbLd['@type'], 'BreadcrumbList');
  assert.equal(breadcrumbLd.itemListElement.length, 2);

  const faqLd = JSON.parse(ldJsonBlocks[2][1]);
  assert.equal(faqLd['@type'], 'FAQPage');
  assert.equal(faqLd.mainEntity.length, 5);

  const h1Matches = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)];
  assert.equal(h1Matches.length, 1);
  assert.equal(h1Matches[0][1].replace(/<[^>]+>/g, '').trim(), 'AI Assistant for Students');

  assert.ok(html.includes('href="/"'));
  assert.ok(html.includes('href="/about"'));

  const plainText = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .toLowerCase();

  assert.ok(!plainText.includes('flashcard'));
  assert.ok(!plainText.includes('quiz'));
  assert.ok(plainText.includes('19 languages'));
  assert.ok(!html.includes('aadeshjaisi6@gmail.com'));
  assert.ok(!html.includes('sagarjaisi92@gmail.com'));
});

test('about.html has valid AboutPage JSON-LD, BreadcrumbList, creator attribution, official logo, and internal links', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'about.html'), 'utf-8');
  assert.ok(html.includes('<link rel="canonical" href="https://aadesh-ai-global.web.app/about" />'));
  assert.ok(html.includes('Created by Aadesh Jaisi'));
  assert.ok(html.includes('src="/logo-512.png"'));
  assert.ok(html.includes('href="/"'));
  assert.ok(html.includes('href="/ai-assistant-for-students"'));

  const ldJsonBlocks = [...html.matchAll(/<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  assert.equal(ldJsonBlocks.length, 2);
  const aboutLd = JSON.parse(ldJsonBlocks[0][1]);
  assert.equal(aboutLd['@type'], 'AboutPage');
  assert.equal(aboutLd.mainEntity?.['@id'], 'https://aadesh-ai-global.web.app/#organization');
  assert.equal(aboutLd.mainEntity?.founder?.name, 'Aadesh Jaisi');

  const crumbLd = JSON.parse(ldJsonBlocks[1][1]);
  assert.equal(crumbLd['@type'], 'BreadcrumbList');
  assert.equal(crumbLd.itemListElement[1].item, 'https://aadesh-ai-global.web.app/about');

  const h1Matches = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)];
  assert.equal(h1Matches.length, 1);
});

test('seo-preview.html enforces noindex and GoogleSearchSimulator renders clear non-live disclaimer and official preview data', async () => {
  const previewHtml = fs.readFileSync(path.resolve(process.cwd(), 'seo-preview.html'), 'utf-8');
  assert.ok(previewHtml.includes('<meta name="robots" content="noindex, nofollow" />'));

  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { GoogleSearchSimulator } = await import('../components/GoogleSearchSimulator.tsx');

  const simHtml = renderToStaticMarkup(React.createElement(GoogleSearchSimulator));
  assert.ok(
    simHtml.includes('Illustrative Google Search Preview. This is not a live Google search result or a guaranteed Google display.')
  );
  assert.ok(simHtml.includes('Aadesh AI Global'));
  assert.ok(simHtml.includes('Unavailable (Pending Creation)'));
  assert.ok(!simHtml.includes('aadeshjaisi6@gmail.com'));
});

test('Homepage internal links and hosting rewrites connect cleanly across /, /about, /ai-assistant-for-students, and /seo-preview', () => {
  const firebaseJson = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase.json'), 'utf-8'));
  assert.ok(
    firebaseJson.hosting.rewrites.some((r: any) => r.source === '/about' && r.destination === '/about.html')
  );
  assert.ok(
    firebaseJson.hosting.rewrites.some(
      (r: any) => r.source === '/ai-assistant-for-students' && r.destination === '/ai-assistant-for-students.html'
    )
  );
  assert.ok(
    firebaseJson.hosting.rewrites.some((r: any) => r.source === '/seo-preview' && r.destination === '/seo-preview.html')
  );

  const vercelJson = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf-8'));
  assert.ok(vercelJson.rewrites.some((r: any) => r.source === '/about' && r.destination === '/about.html'));
  assert.ok(vercelJson.rewrites.some((r: any) => r.source === '/seo-preview' && r.destination === '/seo-preview.html'));

  const swJs = fs.readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf-8');
  assert.ok(swJs.includes("pathname === '/about'"));
  assert.ok(swJs.includes("pathname === '/ai-assistant-for-students'"));
});

test('Static HTML pages contain zero JSX artifacts such as {\' \'} or className', () => {
  const staticFiles = [
    path.resolve(process.cwd(), 'index.html'),
    path.resolve(process.cwd(), 'ai-assistant-for-students.html'),
    path.resolve(process.cwd(), 'about.html'),
    path.resolve(process.cwd(), 'seo-preview.html'),
  ];
  for (const distName of ['index.html', 'ai-assistant-for-students.html', 'about.html', 'seo-preview.html']) {
    const distFile = path.resolve(process.cwd(), 'dist', distName);
    if (fs.existsSync(distFile)) {
      staticFiles.push(distFile);
    }
  }

  for (const filePath of staticFiles) {
    const rawHtml = fs.readFileSync(filePath, 'utf-8');
    const htmlWithoutScripts = rawHtml.replace(/<script[\s\S]*?<\/script>/gi, '');
    assert.doesNotMatch(
      htmlWithoutScripts,
      /\{\s*['"`][^'"`]*['"`]\s*\}/,
      `Found JSX literal expression in static HTML: ${path.basename(filePath)}`
    );
    assert.doesNotMatch(
      htmlWithoutScripts,
      /\bclassName\s*=/,
      `Found React className attribute in static HTML: ${path.basename(filePath)}`
    );
  }
});
