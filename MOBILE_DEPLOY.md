# Mobile App Build & Store Deployment Guide (iOS & Android)

This project uses **Capacitor** (`com.sleepyhollows.tns`) to wrap the live Next.js app at `https://tns.sleepyhollows.com` with native iOS & Android capabilities:

- **Push Notifications & Alerts** (FCM -> iOS APNs & Android, wired into Chat, Session Texts/Reminders, Broadcasts, and Cancellations)
- **App Icon Unread Count Bubbles (Badges)** synced automatically via APNs/FCM payloads and `@capawesome/capacitor-badge`
- **Native Google & Apple Sign-In** (bypasses Google's WebView OAuth block and satisfies Apple Guideline 4.8)
- **In-App Account Deletion** (`DELETE /api/profile` in Profile -> Danger Zone, required by Apple & Google)
- **Deep Linking** (tapping a push notification opens `/chat` or `/dashboard?session=<id>`)
- **Native Polish** (safe-area notch/home-bar insets, themed status bar, haptics, splash screen, offline fallback)

---

## 1. Run the Supabase Migration

Run [migrations/20261215_add_device_tokens.sql](./migrations/20261215_add_device_tokens.sql) in the Supabase SQL Editor to create the `user_device_tokens` table.

---

## 2. Configure Firebase (Unified Push for iOS & Android)

1. Create a free Firebase project at [console.firebase.google.com](https://console.firebase.google.com).
2. **Add Android App** with package name `com.sleepyhollows.tns`:
   - Download `google-services.json` and place it at `android/app/google-services.json`.
3. **Add iOS App** with bundle ID `com.sleepyhollows.tns`:
   - Download `GoogleService-Info.plist` and add it to `ios/App/App/GoogleService-Info.plist` (via Xcode).
   - In Apple Developer Portal -> **Certificates, Identifiers & Profiles -> Keys**, create an **APNs Auth Key (`.p8`)**.
   - Upload the `.p8` key, Key ID, and Apple Team ID in Firebase Console -> **Project Settings -> Cloud Messaging -> Apple app configuration**.
4. **Backend Credentials**:
   - In Firebase Console -> **Project Settings -> Service Accounts**, click **Generate new private key**.
   - Add to your server `.env.local` (Lightsail):
     ```env
     # Option A: Single base64-encoded service account JSON
     FIREBASE_SERVICE_ACCOUNT_JSON=<base64-encoded-json>

     # Option B: Individual fields
     FIREBASE_PROJECT_ID=...
     FIREBASE_CLIENT_EMAIL=...
     FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
     ```

---

## 3. Configure Native Sign-In (Google & Apple)

Add these environment variables to `.env.local` on your production server:

```env
# Google (Web + iOS OAuth client IDs from Google Cloud Console)
NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID=<same as GOOGLE_CLIENT_ID>
NEXT_PUBLIC_GOOGLE_IOS_CLIENT_ID=<iOS OAuth Client ID>
GOOGLE_IOS_CLIENT_ID=<iOS OAuth Client ID>

# Apple Sign-In (Apple Developer Portal -> Services ID + Key)
APPLE_ID=<Services ID or Bundle ID>
APPLE_SECRET=<generated Apple client secret JWT>
APPLE_BUNDLE_ID=com.sleepyhollows.tns
NEXT_PUBLIC_APPLE_CLIENT_ID=com.sleepyhollows.tns
```

> Also add your **Reversed iOS Google Client ID** as a URL Scheme in Xcode (`ios/App/App/Info.plist` -> `CFBundleURLTypes`).

---

## 4. App Icons & Splash Screens

Generate all iOS & Android app icon and splash sizes from `public/logo.png` using `@capacitor/assets`:

```bash
mkdir -p assets
cp public/logo.png assets/icon-only.png
cp public/logo.png assets/splash.png
npx @capacitor/assets generate --iconBackgroundColor '#0a0a0a' --splashBackgroundColor '#0a0a0a'
```

---

## 5. Build & Submit to Apple App Store (macOS + Xcode)

1. Install **Xcode** from the Mac App Store (Apple Developer Program membership required).
2. Sync plugins & open Xcode:
   ```bash
   npm run cap:sync
   npm run cap:ios
   ```
3. In Xcode -> **App Target -> Signing & Capabilities**:
   - Select your Apple Developer Team and Bundle ID `com.sleepyhollows.tns`.
   - Click **+ Capability** and add:
     - **Push Notifications**
     - **Background Modes** -> check **Remote notifications**
     - **Sign in with Apple**
     - **Associated Domains** -> add `applinks:tns.sleepyhollows.com`
4. Update `ios/App/App/AppDelegate.swift` to forward APNs device tokens to Firebase Messaging (standard Firebase + Capacitor push setup).
5. Select **Any iOS Device (arm64)** -> **Product -> Archive** -> **Distribute App -> App Store Connect** (test via TestFlight first, then submit for App Store review).

---

## 6. Build & Submit to Google Play Store (Android Studio)

1. Install **Android Studio** (includes JDK + Android SDK) and register a Google Play Console account.
2. Place `google-services.json` in `android/app/google-services.json`.
3. Sync plugins & open Android Studio:
   ```bash
   npm run cap:sync
   npm run cap:android
   ```
4. In Android Studio: **Build -> Generate Signed App Bundle / APK -> Android App Bundle (`.aab`)**.
5. Upload the `.aab` to **Google Play Console** (Internal Testing -> Production).

---

## Local Development Against `localhost:3000`

```bash
npm run dev
npm run cap:dev
```
