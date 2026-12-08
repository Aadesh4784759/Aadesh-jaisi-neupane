export interface RoadmapTask {
  week: 1 | 2 | 3 | 4;
  title: string;
  priority: 'Critical' | 'High' | 'Medium';
  effort: string;
  dependencies: string;
  verificationMethod: string;
  freeAlternative: string;
  successMeasurement: string;
  status: 'completed' | 'partially_completed' | 'pending_manual';
}

export const OFFICIAL_BRAND_IDENTITY = {
  brandName: 'Aadesh AI Global',
  alternateName: 'Aadesh AI',
  creator: 'Aadesh Jaisi',
  tagline: 'One AI. Endless Possibilities.',
  canonicalOrigin: 'https://aadesh-ai-global.web.app/',
  audience: 'Students and general users worldwide',
  productType: 'Multilingual AI assistant (19 languages)',
  hosting: 'Firebase Hosting (frontend) + Vercel / Express API (backend)',
  homepageTitle: 'Aadesh AI Global | Multilingual AI Assistant',
  homepageDescription:
    'Discover Aadesh AI Global, a multilingual AI assistant for students and everyday users. Explore AI chat, translation and study support in one platform.',
  aboutTitle: 'About Aadesh AI Global | Creator, Mission & Platform',
  aboutUrl: 'https://aadesh-ai-global.web.app/about',
  studentTitle: 'AI Assistant for Students | Aadesh AI Global',
  studentUrl: 'https://aadesh-ai-global.web.app/ai-assistant-for-students',
  verificationCode: 'google60cc6b88a7d71b58',
} as const;

export const FAVICON_AND_LOGO_ASSETS = [
  {
    name: 'Multi-size ICO Favicon',
    path: '/favicon.ico',
    format: 'ICO (16x16, 32x32, 48x48, 96x96)',
    usage: 'Legacy browsers & Google Favicon crawler fallback',
  },
  {
    name: 'Standard PNG Favicon',
    path: '/favicon.png',
    format: 'PNG (96x96)',
    usage: 'Google Search favicon requirement (>= 96x96)',
  },
  {
    name: 'High-Res PNG App Icon',
    path: '/favicon-192x192.png',
    format: 'PNG (192x192)',
    usage: 'Chrome tabs, Android shortcuts, PWA manifest',
  },
  {
    name: 'Apple Touch Icon',
    path: '/apple-touch-icon.png',
    format: 'PNG (180x180)',
    usage: 'iOS Safari bookmarks & home screen icon',
  },
  {
    name: 'Organization Logo PNG',
    path: '/logo-512.png',
    format: 'PNG (512x512)',
    usage: 'Schema.org Organization logo & PWA splash icon (>= 112x112)',
  },
  {
    name: 'Vector Favicon SVG',
    path: '/icon.svg',
    format: 'SVG (512x512 viewBox)',
    usage: 'Modern scalable browser tab icon',
  },
  {
    name: 'Open Graph Social Card',
    path: '/og-image.jpg',
    format: 'JPEG (1200x630)',
    usage: 'Open Graph & Twitter large summary social shares',
  },
] as const;

export const SOCIAL_BRAND_SPEC = {
  ready: false,
  statusNote:
    'Official social profiles are not created yet. Do not add sameAs links to JSON-LD until accounts are created and verified by Aadesh Jaisi.',
  consistentBrandName: 'Aadesh AI Global',
  shortBio:
    'Aadesh AI Global — Multilingual AI assistant by Aadesh Jaisi. One AI. Endless Possibilities. AI chat, study support & translation in 19 languages.',
  websiteLinkFormat: 'https://aadesh-ai-global.web.app/',
  profileLogoDimensions: '512x512 px or 800x800 px PNG (/logo-512.png)',
  coverImageDimensions: '1500x500 px (X/Header) · 1200x630 px (OG/LinkedIn/Facebook)',
  suggestedUsernames: [
    '@aadeshaiglobal',
    'aadesh-ai-global',
    '@aadeshai_global',
  ],
  platforms: [
    { platform: 'YouTube', status: 'Not Created Yet', handle: '@aadeshaiglobal (suggested)' },
    { platform: 'GitHub', status: 'Not Created Yet', handle: 'aadesh-ai-global (suggested)' },
    { platform: 'X (Twitter)', status: 'Not Created Yet', handle: '@aadeshaiglobal (suggested)' },
    { platform: 'LinkedIn', status: 'Not Created Yet', handle: 'company/aadesh-ai-global (suggested)' },
    { platform: 'Facebook', status: 'Not Created Yet', handle: 'aadeshaiglobal (suggested)' },
  ],
} as const;

export const GBP_ASSESSMENT = {
  eligibleForGoogleBusinessProfile: false,
  summary:
    'Aadesh AI Global is an online-only software product without a staffed storefront or eligible in-person customer operation. Under Google Business Profile guidelines, online-only software brands do not qualify for a physical Business Profile.',
  existingExternalListingGuidance: [
    'Do not claim, edit, merge, or report another third-party "Aadesh AI" business listing whose ownership is unknown.',
    'Instead of Google Business Profile, build entity disambiguation in Google Search using Organization + SoftwareApplication + WebSite + Person Schema.org JSON-LD anchored to https://aadesh-ai-global.web.app/.',
    'Always refer consistently to "Aadesh AI Global" and "Created by Aadesh Jaisi" across titles, homepage copy, /about, and future verified social profiles.',
  ],
} as const;

export const THIRTY_DAY_ROADMAP: RoadmapTask[] = [
  {
    week: 1,
    title: 'Deploy verified PNG/ICO favicon & logo assets and 1200x630 OG image',
    priority: 'Critical',
    effort: 'Completed in codebase (awaiting manual deploy)',
    dependencies: 'Firebase Hosting deployment',
    verificationMethod: 'Inspect HTTP 200 & Content-Type headers for /favicon.ico, /favicon.png, /logo-512.png',
    freeAlternative: 'curl -I & Google Rich Results Test',
    successMeasurement: 'Favicon renders cleanly in Chrome tabs and passes Google Favicon size rules (>= 48px / 96px)',
    status: 'completed',
  },
  {
    week: 1,
    title: 'Submit updated sitemap.xml and request indexing for /, /about, and /ai-assistant-for-students',
    priority: 'Critical',
    effort: '20 minutes',
    dependencies: 'Firebase Hosting deploy + Google Search Console property',
    verificationMethod: 'Search Console -> Sitemaps & URL Inspection (Live Test)',
    freeAlternative: 'Google Search Console (free)',
    successMeasurement: 'Sitemap processed cleanly with 3 canonical URLs and zero crawl errors',
    status: 'pending_manual',
  },
  {
    week: 2,
    title: 'Validate About page & internal links between /, /about, and /ai-assistant-for-students',
    priority: 'High',
    effort: 'Completed in codebase',
    dependencies: 'Production deploy',
    verificationMethod: 'Check crawlable HTML navigation links & BreadcrumbList JSON-LD',
    freeAlternative: 'Rich Results Test + Schema Markup Validator',
    successMeasurement: 'All 3 public pages interlinked without orphan pages or broken links',
    status: 'completed',
  },
  {
    week: 2,
    title: 'Audit Core Web Vitals, Largest Contentful Paint, and mobile usability in Search Console',
    priority: 'High',
    effort: '30 minutes',
    dependencies: 'Live user traffic & Search Console telemetry',
    verificationMethod: 'PageSpeed Insights & Search Console Core Web Vitals report',
    freeAlternative: 'PageSpeed Insights + Lighthouse CLI',
    successMeasurement: 'Mobile & Desktop CLS < 0.1 and zero mobile viewport overflow errors',
    status: 'pending_manual',
  },
  {
    week: 3,
    title: 'Register consistent official @aadeshaiglobal handles and publish verified descriptions',
    priority: 'Medium',
    effort: '1–2 hours',
    dependencies: 'Owner account registration by Aadesh Jaisi',
    verificationMethod: 'Verify matching handle, bio, /logo-512.png, and canonical link to https://aadesh-ai-global.web.app/',
    freeAlternative: 'Organic profiles (YouTube, GitHub, LinkedIn, X)',
    successMeasurement: 'Only add verified profile URLs into Organization JSON-LD sameAs after live verification',
    status: 'pending_manual',
  },
  {
    week: 3,
    title: 'Publish genuine student & Nepali language usage guides on demand (no thin filler pages)',
    priority: 'Medium',
    effort: '2–3 hours',
    dependencies: 'Verified live feature set',
    verificationMethod: 'Confirm unique educational value, honest limitations, and internal links',
    freeAlternative: 'Static curated HTML guides served from Firebase Hosting',
    successMeasurement: 'Measurable organic impressions for branded and study queries in Search Console',
    status: 'pending_manual',
  },
  {
    week: 4,
    title: 'Review Search Console impressions, clicks, queries, and canonical selection after 14–28 days',
    priority: 'High',
    effort: '45 minutes',
    dependencies: '2–4 weeks of post-deploy Google indexing data',
    verificationMethod: 'Search Console -> Performance & Pages indexing reports',
    freeAlternative: 'Google Search Console CSV export',
    successMeasurement: 'Google selects https://aadesh-ai-global.web.app/ as user-declared and Google-selected canonical',
    status: 'pending_manual',
  },
];
