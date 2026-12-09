# LocalCloud Windows (.exe) Build Guide

## Prerequisites
- Windows 10/11 with Node.js 22+ installed

## One-Click Build (.exe Installer & Portable)
Double-click `build-windows-exe.bat` in the extracted folder, or run from the project root:
1. `npm install && npm run build`
2. `cd desktop && npm install && npm run dist:win`

Output binaries are generated in `desktop/dist-exe/`:
- `LocalCloud Setup 1.0.0.exe` (NSIS installer)
- `LocalCloud 1.0.0.exe` (Portable standalone executable)

When launched on Windows, LocalCloud starts on port `3000` and advertises `_localcloud._tcp.local.` over Wi-Fi so the Android `.apk` discovers it automatically.

