import type { CapacitorConfig } from '@capacitor/cli';

const serverUrl = process.env.CAPACITOR_SERVER_URL || 'https://tns.sleepyhollows.com';

const config: CapacitorConfig = {
    appId: 'com.sleepyhollows.tns',
    appName: 'Sleepy Hollows',
    webDir: 'mobile/www',
    server: {
        url: serverUrl,
        cleartext: serverUrl.startsWith('http://'),
        errorPath: 'index.html',
        allowNavigation: [
            'tns.sleepyhollows.com',
            'sleepyhollows.com',
            '*.sleepyhollows.com',
            'accounts.google.com',
            'appleid.apple.com',
            '*.supabase.co',
        ],
    },
    ios: {
        contentInset: 'automatic',
        allowsLinkPreview: false,
        scrollEnabled: true,
        backgroundColor: '#0a0a0a',
    },
    android: {
        backgroundColor: '#0a0a0a',
        allowMixedContent: false,
        captureInput: true,
    },
    plugins: {
        SplashScreen: {
            launchShowDuration: 1500,
            launchAutoHide: true,
            backgroundColor: '#0a0a0a',
            showSpinner: false,
        },
        StatusBar: {
            overlaysWebView: false,
            style: 'DARK',
            backgroundColor: '#0a0a0a',
        },
        PushNotifications: {
            presentationOptions: ['badge', 'sound', 'alert'],
        },
        Badge: {
            persist: true,
            autoClear: false,
        },
        LocalNotifications: {
            smallIcon: 'ic_stat_icon_config_sample',
            iconColor: '#8b5cf6',
        },
        SocialLogin: {
            providers: {
                google: true,
                apple: true,
                facebook: false,
                twitter: false,
            },
        },
    },
};

export default config;
