import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('index.html has approved title, description, canonical, Open Graph, Twitter, favicons, and WebSite JSON-LD without duplicates', async () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');

  const expectedTitle = 'Aadesh AI Global | Free Multilingual AI Assistant';
  const expectedDesc =
    'Discover Aadesh AI Global, the top-rated Nepali AI Assistant and AI Assistant for Students. Free multilingual chat, translation, and study tools for everyone.';

  assert.ok(expectedDesc.length >= 150 && expectedDesc.length <= 160);
  assert.ok(expectedDesc.includes('Nepali AI Assistant'));
  assert.ok(expectedDesc.includes('AI Assistant for Students'));
  assert.ok(expectedDesc.includes('Free multilingual chat'));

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

  const { SUPPORTED_LANGUAGES } = await import('../data/languages.ts');
  const ldJsonBlocks = [...html.matchAll(/<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  assert.equal(ldJsonBlocks.length, 2);
  const jsonLd = JSON.parse(ldJsonBlocks[0][1]);
  assert.equal(jsonLd['@context'], 'https://schema.org');
  assert.equal(jsonLd['@type'], 'WebSite');
  assert.equal(jsonLd.name, 'Aadesh AI Global');
  assert.equal(jsonLd.alternateName, 'Aadesh AI');
  assert.equal(jsonLd.url, 'https://aadesh-ai-global.web.app/');
  assert.equal(jsonLd.description, expectedDesc);
  assert.deepEqual(
    jsonLd.inLanguage,
    SUPPORTED_LANGUAGES.map((l) => l.code)
  );
  assert.equal(jsonLd.creator?.['@type'], 'Person');
  assert.equal(jsonLd.creator?.name, 'Aadesh Jaisi');
  assert.equal(jsonLd.aggregateRating, undefined);

  const ldJsonBlocksAll = [...html.matchAll(/<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  assert.equal(ldJsonBlocksAll.length, 2);
  const faqJsonLd = JSON.parse(ldJsonBlocksAll[1][1]);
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

test('public/sitemap.xml, public/sitemap.txt, and public/robots.txt stay aligned with canonical public URLs', () => {
  const sitemapXml = fs.readFileSync(path.resolve(process.cwd(), 'public/sitemap.xml'), 'utf-8');
  const sitemapTxt = fs.readFileSync(path.resolve(process.cwd(), 'public/sitemap.txt'), 'utf-8');
  const robots = fs.readFileSync(path.resolve(process.cwd(), 'public/robots.txt'), 'utf-8');

  assert.ok(sitemapXml.includes('<loc>https://aadesh-ai-global.web.app/</loc>'));
  assert.ok(sitemapXml.includes('<loc>https://aadesh-ai-global.web.app/ai-assistant-for-students</loc>'));
  assert.ok(!sitemapXml.includes('firebaseapp.com'));
  const txtLines = sitemapTxt
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  assert.deepEqual(txtLines, [
    'https://aadesh-ai-global.web.app/',
    'https://aadesh-ai-global.web.app/ai-assistant-for-students',
  ]);
  assert.ok(robots.includes('Sitemap: https://aadesh-ai-global.web.app/sitemap.xml'));
  assert.ok(robots.includes('Sitemap: https://aadesh-ai-global.web.app/sitemap.txt'));
  assert.ok(!robots.includes('firebaseapp.com'));
});

test('Unauthenticated homepage renders single semantic H1, H2/H3 overview, mandatory login, and no private data', async () => {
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

  // Accessible in-page anchor navigation targets match rendered section/article IDs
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

  // All 6 target SEO keywords appear naturally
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

  // Verified capabilities & honest usage limits match codebase data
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
  assert.ok(plainOverview.includes('offline travel phrasebook'));
  assert.ok(plainOverview.includes('Image Studio'));

  // Mandatory login/signup remains enforced
  assert.ok(authGateHtml.includes('role="tablist"'));
  assert.ok(authGateHtml.includes('>Login</button>'));
  assert.ok(authGateHtml.includes('>Sign Up</button>'));
  assert.ok(authGateHtml.includes('Login to AI Dashboard'));
  assert.ok(authGateHtml.includes('Continue with Google'));
  assert.ok(authGateHtml.includes('Verified account required'));
  assert.ok(authGateHtml.includes('type="email"'));
  assert.ok(authGateHtml.includes('type="password"'));

  // No private conversations, user data, or protected app views are rendered publicly
  assert.ok(!combinedHtml.includes('AdminDashboardView'));
  assert.ok(!combinedHtml.includes('PowerMemorySection'));
  assert.ok(!combinedHtml.includes('HistoryView'));
  assert.ok(!combinedHtml.includes('NavigationDock'));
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

  // Confirm Suspense rendered the fallback shell and used <p> instead of <h1>
  assert.ok(splashFallbackHtml.includes('Initializing Aadesh AI...'));
  assert.ok(!/<h1[\s>]/i.test(splashFallbackHtml));
  assert.ok(/<p\b[^>]*>Aadesh\s*<span[^>]*>AI<\/span><\/p>/i.test(splashFallbackHtml));

  // Combined fallback + MandatoryAuthGate still yields exactly one semantic H1
  const combinedFallbackHtml = `${splashFallbackHtml}${authGateHtml}`;
  const h1Matches = [...combinedFallbackHtml.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)];
  assert.equal(h1Matches.length, 1);
  const plainH1 = h1Matches[0][1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  assert.equal(plainH1, 'Aadesh AI Global');
});

test('Homepage contains H2 What You Can Do with Aadesh AI Global followed by expected H3 SEO sections', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { MandatoryAuthGate } = await import('../components/MandatoryAuthGate.tsx');

  const authGateHtml = renderToStaticMarkup(
    React.createElement(MandatoryAuthGate, {
      firebaseUser: null,
      onVerifiedComplete: () => {},
    })
  );

  assert.ok(authGateHtml.includes('What You Can Do with Aadesh AI Global'));
  const h3Texts = [...authGateHtml.matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>/gi)].map((m) =>
    m[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim()
  );
  assert.ok(h3Texts.length >= 4);
  assert.ok(h3Texts.includes('Free AI Chatbot & Multilingual Chat'));
  assert.ok(h3Texts.includes('Nepali AI Assistant Support'));
  assert.ok(h3Texts.includes('AI Assistant for Students & Study'));
  assert.ok(h3Texts.includes('AI Translation Assistant & Voice'));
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

  const ogUrls = html.match(/<meta\s+property=["']og:url["'][^>]*>/gi) ?? [];
  assert.equal(ogUrls.length, 1);
  assert.ok(ogUrls[0].includes(`content="${expectedCanonical}"`));

  const ogTitles = html.match(/<meta\s+property=["']og:title["'][^>]*>/gi) ?? [];
  assert.equal(ogTitles.length, 1);
  assert.ok(ogTitles[0].includes(`content="${expectedTitle}"`));

  const twitterTitles = html.match(/<meta\s+name=["']twitter:title["'][^>]*>/gi) ?? [];
  assert.equal(twitterTitles.length, 1);
  assert.ok(twitterTitles[0].includes(`content="${expectedTitle}"`));

  const ldJsonBlocks = [...html.matchAll(/<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  assert.equal(ldJsonBlocks.length, 3);

  const webPageLd = JSON.parse(ldJsonBlocks[0][1]);
  assert.equal(webPageLd['@context'], 'https://schema.org');
  assert.equal(webPageLd['@type'], 'WebPage');
  assert.equal(webPageLd.url, expectedCanonical);
  assert.equal(webPageLd.isPartOf?.url, 'https://aadesh-ai-global.web.app/');

  const breadcrumbLd = JSON.parse(ldJsonBlocks[1][1]);
  assert.equal(breadcrumbLd['@type'], 'BreadcrumbList');
  assert.equal(breadcrumbLd.itemListElement.length, 2);
  assert.equal(breadcrumbLd.itemListElement[1].item, expectedCanonical);

  const faqLd = JSON.parse(ldJsonBlocks[2][1]);
  assert.equal(faqLd['@type'], 'FAQPage');
  assert.equal(faqLd.mainEntity.length, 5);
  for (const item of faqLd.mainEntity) {
    assert.equal(item['@type'], 'Question');
    assert.equal(item.acceptedAnswer['@type'], 'Answer');
    assert.ok(typeof item.acceptedAnswer.text === 'string' && item.acceptedAnswer.text.length > 0);
  }

  const h1Matches = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)];
  assert.equal(h1Matches.length, 1);
  const plainH1 = h1Matches[0][1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  assert.equal(plainH1, 'AI Assistant for Students');

  const h2Matches = [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/gi)].map((m) =>
    m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
  );
  assert.ok(h2Matches.includes('How Aadesh AI Global Can Help Students'));
  assert.ok(h2Matches.includes('Why Use Aadesh AI Global?'));
  assert.ok(h2Matches.includes('Who Can Use It?'));
  assert.ok(h2Matches.includes('Frequently Asked Questions'));
  assert.ok(h2Matches.includes('Start Learning with Aadesh AI Global'));

  // Internal links back to homepage and existing public anchor sections
  assert.ok(html.includes('href="/"'));
  assert.ok(html.includes('href="/#ai-assistant-students"'));
  assert.ok(html.includes('href="/#ai-translation-assistant"'));
  assert.ok(html.includes('href="/#nepali-ai-assistant"'));
  assert.ok(html.includes('href="/#free-ai-chatbot"'));
  assert.ok(html.includes('href="/#free-multilingual-access"'));

  // Target keyword coverage & factual editorial guardrails (no fabricated quiz/flashcard claims)
  const plainText = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .toLowerCase();

  for (const kw of [
    'ai assistant for students',
    'ai learning assistant for students',
    'ai study tools',
    'ai study helper',
    'free ai assistant for students',
  ]) {
    assert.ok(plainText.includes(kw), `Missing keyword on student page: ${kw}`);
  }
  assert.ok(!plainText.includes('flashcard'));
  assert.ok(!plainText.includes('quiz'));
  assert.ok(plainText.includes('19 languages'));
  assert.ok(plainText.includes('not a replacement for teachers, textbooks, or independent thinking'));

  // No private credentials or accounts leaked
  assert.ok(!html.includes('aadeshjaisi6@gmail.com'));
  assert.ok(!html.includes('sagarjaisi92@gmail.com'));
  assert.ok(!html.includes('AIza'));
});

test('Homepage internal links and hosting rewrites connect cleanly to /ai-assistant-for-students', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { MandatoryAuthGate } = await import('../components/MandatoryAuthGate.tsx');

  const authGateHtml = renderToStaticMarkup(
    React.createElement(MandatoryAuthGate, {
      firebaseUser: null,
      onVerifiedComplete: () => {},
    })
  );
  assert.ok(authGateHtml.includes('href="/ai-assistant-for-students"'));

  const firebaseJson = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase.json'), 'utf-8'));
  assert.ok(
    firebaseJson.hosting.rewrites.some(
      (r: any) => r.source === '/ai-assistant-for-students' && r.destination === '/ai-assistant-for-students.html'
    )
  );
  assert.ok(
    firebaseJson.hosting.rewrites.some((r: any) => r.source === '**' && r.destination === '/index.html')
  );

  const vercelJson = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf-8'));
  assert.ok(
    Array.isArray(vercelJson.redirects) &&
      vercelJson.redirects.some(
        (r: any) =>
          r.source === '/ai-assistant-for-students/' &&
          r.destination === '/ai-assistant-for-students' &&
          r.permanent === true
      )
  );
  assert.ok(
    vercelJson.rewrites.some(
      (r: any) => r.source === '/ai-assistant-for-students' && r.destination === '/ai-assistant-for-students.html'
    )
  );

  const swJs = fs.readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf-8');
  assert.ok(swJs.includes("pathname === '/ai-assistant-for-students'"));
});

test('Static HTML pages contain zero JSX artifacts such as {\' \'} or className', () => {
  const staticFiles = [
    path.resolve(process.cwd(), 'index.html'),
    path.resolve(process.cwd(), 'ai-assistant-for-students.html'),
  ];
  const distStudentHtml = path.resolve(process.cwd(), 'dist/ai-assistant-for-students.html');
  if (fs.existsSync(distStudentHtml)) {
    staticFiles.push(distStudentHtml);
  }
  const distIndexHtml = path.resolve(process.cwd(), 'dist/index.html');
  if (fs.existsSync(distIndexHtml)) {
    staticFiles.push(distIndexHtml);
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

