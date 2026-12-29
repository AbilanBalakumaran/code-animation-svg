import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.abilanbalakumaran.nexus',
  appName: 'Nexus',
  webDir: 'www',
  bundledWebRuntime: false,
  plugins: {
    StatusBar: {
      overlaysWebView: true,
      style: 'DEFAULT'
    },
    Keyboard: {
      resize: 'native'
    }
  }
};

export default config;
