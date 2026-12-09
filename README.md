# LocalCloud Photos

Private, local-first photo library with a Windows desktop host and Android companion app.

## Projects

- `LocalCloudDesktop-EXE/` — React/Vite interface, local Node API and Electron Windows host.
- `LocalCloudMobile-Android/` — native Android app (Kotlin + Jetpack Compose) with Wi-Fi backup.

## Build Windows app

Requirements: Node.js 22 on Windows.

```powershell
cd LocalCloudDesktop-EXE
npm install
npm run build
cd desktop
npm install
npm run dist:win
```

Installer and portable EXE are written to `LocalCloudDesktop-EXE/desktop/dist-exe/`.

## Build Android APK

Requirements: JDK 17 and Gradle 8.10.2.

```powershell
cd LocalCloudMobile-Android
gradle assembleDebug
```

APK output: `app/build/outputs/apk/debug/app-debug.apk`.

GitHub Actions builds both artifacts on pushes to `main` and manual runs. Download APK and EXE from the workflow run's **Artifacts** section.

## First connection check

1. Install and launch the Windows app; allow it on the private network in Windows Firewall.
2. On Android, grant photo access and open **Sync**.
3. Select the discovered PC or enter its LAN address with port `3000`, then use **Test & Save**.
4. Press **Sync Now** and confirm a new photo appears in the PC library.

The first test build uses HTTP on the local network. Use only on a trusted private Wi-Fi network.

