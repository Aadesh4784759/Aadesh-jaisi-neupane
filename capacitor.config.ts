import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.aadeshjaisi.aadeshai',
  appName: 'Aadesh AI Global',
  webDir: 'dist',
  backgroundColor: '#070510',
  server: {
    androidScheme: 'https',
    allowNavigation: [
      'aadesh-ai-global.web.app',
      'aadesh-ai-global.firebaseapp.com',
      'aadesh-jaisi-neupane.vercel.app',
      '*.google.com',
      '*.googleapis.com',
    ],
  },
  android: {
    backgroundColor: '#070510',
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1500,
      launchAutoHide: true,
      backgroundColor: '#070510',
      androidSplashResourceName: 'splash',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
      splashFullScreen: true,
      splashImmersive: false,
    },
    StatusBar: {
      overlaysWebView: false,
      style: 'DARK',
      backgroundColor: '#070510',
    },
    Keyboard: {
      resize: 'body',
      resizeOnFullScreen: true,
    },
  },
};

export default config;
