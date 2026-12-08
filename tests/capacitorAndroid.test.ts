import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildApiUrl,
  PRODUCTION_VERCEL_API_ORIGIN,
  resolveApiBaseUrl,
} from '../src/utils/apiConfig';

process.env.AADESH_SKIP_SERVER_LISTEN = '1';

test('AND1: Capacitor config and Android project use com.aadeshjaisi.aadeshai, Aadesh AI Global, dist/ webDir, and brand icons/splash', () => {
  const capConfigSrc = fs.readFileSync(path.resolve(process.cwd(), 'capacitor.config.ts'), 'utf8');
  assert.match(capConfigSrc, /appId:\s*'com\.aadeshjaisi\.aadeshai'/);
  assert.match(capConfigSrc, /appName:\s*'Aadesh AI Global'/);
  assert.match(capConfigSrc, /webDir:\s*'dist'/);
  assert.match(capConfigSrc, /androidScheme:\s*'https'/);
  assert.match(capConfigSrc, /webContentsDebuggingEnabled:\s*false/);

  const stringsXml = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/res/values/strings.xml'),
    'utf8'
  );
  assert.match(stringsXml, /<string name="app_name">Aadesh AI Global<\/string>/);
  assert.match(stringsXml, /<string name="package_name">com\.aadeshjaisi\.aadeshai<\/string>/);

  const buildGradle = fs.readFileSync(path.resolve(process.cwd(), 'android/app/build.gradle'), 'utf8');
  assert.match(buildGradle, /applicationId "com\.aadeshjaisi\.aadeshai"/);
  assert.match(buildGradle, /ANDROID_KEYSTORE_PATH/);
  assert.equal(/storePassword\s+['"][^'"]+['"]/.test(buildGradle), false);
  assert.equal(/keyPassword\s+['"][^'"]+['"]/.test(buildGradle), false);

  const manifestXml = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/AndroidManifest.xml'),
    'utf8'
  );
  assert.match(manifestXml, /android:allowBackup="false"/);
  assert.match(manifestXml, /android:usesCleartextTraffic="false"/);
  assert.match(manifestXml, /android:windowSoftInputMode="adjustResize"/);
  assert.match(manifestXml, /android\.permission\.INTERNET/);
  assert.match(manifestXml, /android\.permission\.CAMERA/);
  assert.match(manifestXml, /android\.permission\.RECORD_AUDIO/);

  // Generated launcher icons and splash screens exist from official logo
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png')),
    true
  );
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), 'android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml')),
    true
  );
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), 'android/app/src/main/res/drawable/splash.png')),
    true
  );
  assert.equal(
    fs.existsSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/aadeshjaisi/aadeshai/MainActivity.java')
    ),
    true
  );
});

test('AND2: API routing & CORS support Capacitor Android native runtime while preserving web localhost behavior', async () => {
  assert.equal(
    resolveApiBaseUrl({
      envApiBaseUrl: '',
      windowOrigin: 'https://localhost',
      windowHostname: 'localhost',
      isNativePlatform: true,
    }),
    PRODUCTION_VERCEL_API_ORIGIN
  );
  assert.equal(
    buildApiUrl('/api/chat/stream', {
      envApiBaseUrl: '',
      windowOrigin: 'capacitor://localhost',
      windowHostname: 'localhost',
    }),
    `${PRODUCTION_VERCEL_API_ORIGIN}/api/chat/stream`
  );
  assert.equal(
    resolveApiBaseUrl({
      envApiBaseUrl: '',
      windowOrigin: 'http://localhost:3000',
      windowHostname: 'localhost',
      isNativePlatform: false,
    }),
    ''
  );

  const { isAllowedCorsOrigin } = await import('../server');
  assert.equal(isAllowedCorsOrigin('https://localhost'), true);
  assert.equal(isAllowedCorsOrigin('capacitor://localhost'), true);
  assert.equal(isAllowedCorsOrigin('ionic://localhost'), true);
});

test('AND3: Web PWA stays active in browsers while Capacitor Android disables SW interference and implements back/lifecycle integration', () => {
  const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  assert.match(indexHtml, /navigator\.serviceWorker\.register\('\/sw\.js'\)/);
  assert.match(indexHtml, /Capacitor\.isNativePlatform/);

  const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.match(appSrc, /configureNativeSystemBars/);
  assert.match(appSrc, /hideNativeSplashScreen/);
  assert.match(appSrc, /registerAndroidLifecycleAndBackHandler/);

  const runtimeSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/utils/capacitorRuntime.ts'), 'utf8');
  assert.match(runtimeSrc, /@capacitor\/app/);
  assert.match(runtimeSrc, /@capacitor\/status-bar/);
  assert.match(runtimeSrc, /@capacitor\/splash-screen/);
  assert.match(runtimeSrc, /@capacitor\/keyboard/);
});

test('AND4: GitHub Actions android-build.yml workflow is cleanly separated from firebase-hosting.yml and protects secrets', () => {
  const androidWorkflow = fs.readFileSync(
    path.resolve(process.cwd(), '.github/workflows/android-build.yml'),
    'utf8'
  );
  assert.match(androidWorkflow, /runs-on:\s*ubuntu-latest/);
  assert.match(androidWorkflow, /oven-sh\/setup-bun@v2/);
  assert.match(androidWorkflow, /bun install --frozen-lockfile/);
  assert.match(androidWorkflow, /bun run build/);
  assert.match(androidWorkflow, /actions\/setup-java@v4/);
  assert.match(androidWorkflow, /java-version:\s*'21'/);
  assert.match(androidWorkflow, /android-actions\/setup-android@v4/);
  assert.match(androidWorkflow, /platform-tools\s+platforms;android-36\s+build-tools;36\.0\.0/);
  assert.equal(/packages:\s*['"][^'"]*(?:^|\s)tools(?:\s|$)/.test(androidWorkflow), false);
  assert.match(androidWorkflow, /sdkmanager["']?\s+--licenses/);
  assert.match(androidWorkflow, /cap sync android/);
  assert.match(androidWorkflow, /bundleRelease/);
  assert.match(androidWorkflow, /actions\/upload-artifact@v4/);
  assert.match(androidWorkflow, /ANDROID_KEYSTORE_BASE64/);

  const firebaseWorkflow = fs.readFileSync(
    path.resolve(process.cwd(), '.github/workflows/firebase-hosting.yml'),
    'utf8'
  );
  assert.match(firebaseWorkflow, /Deploy Aadesh AI to Firebase Hosting/);
  assert.match(firebaseWorkflow, /FirebaseExtended\/action-hosting-deploy@v0/);

  const gitignore = fs.readFileSync(path.resolve(process.cwd(), '.gitignore'), 'utf8');
  assert.match(gitignore, /\.jks/);
  assert.match(gitignore, /\.keystore/);
  assert.match(gitignore, /\.env\*/);
  assert.match(gitignore, /google-services\.json/);
});
