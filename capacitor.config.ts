import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor wrapper config for the Android app. The web build (dist/public) is bundled into the APK
 * and served from https://localhost inside the WebView. For online leaderboards build the web bundle
 * with VITE_API_BASE set to the deployed server URL (see README, "Play on your phone").
 */
const config: CapacitorConfig = {
  appId: 'com.digdown.game',
  appName: 'Dig Down',
  webDir: 'dist/public',
  backgroundColor: '#0a0806',
  server: {
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#0a0806',
    // webContentsDebuggingEnabled is left unset: Capacitor enables remote debugging (chrome://inspect)
    // only for debuggable builds, so release APKs have it off.
    allowMixedContent: false,
  },
  plugins: {
    SplashScreen: {
      launchAutoHide: false,
      backgroundColor: '#0a0806',
      showSpinner: false,
      androidScaleType: 'CENTER_CROP',
    },
    // Built into @capacitor/core (Capacitor 8+): immersive fullscreen + safe-area insets exposed to CSS.
    SystemBars: {
      insetsHandling: 'css',
      initialViewportFitValueHint: 'cover',
      style: 'DARK',
      hidden: true,
    },
  },
};

export default config;
