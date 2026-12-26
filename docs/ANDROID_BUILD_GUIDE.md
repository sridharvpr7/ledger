# Android build guide and status

## Current status

No Capacitor configuration, native Android project, Gradle wrapper, APK, or AAB was found in the repository during the release review. Android packaging and physical-device validation are blocked. No application ID, signing identity, version code, or Play signing compatibility decision is recorded here.

## Required before beta

Evaluate Capacitor against the current Vite routing, Supabase OAuth callback and session persistence, secure credential storage, file/camera access, notifications, offline queue, Android back navigation, keyboard behavior, and service-worker assumptions. Decide an application ID and signing model before generating a release keystore. Keep signing materials outside Git and configure credentials only in a protected build environment.

Then produce release APK and AAB, verify signatures and checksums, and test fresh install, update, auth, transactions, uploads, offline/reconnect, notifications, restart, and account deletion on physical Android devices. See [RELEASE_STATUS.md](RELEASE_STATUS.md). No artifact is currently available for distribution.
