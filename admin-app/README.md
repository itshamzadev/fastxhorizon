# FASTXHORIZON Admin (Android)

One app for administrators: orders, alerts and the FXH Code scanner. React and Vite inside Capacitor; the code reader is `../fxh-code`.

- `npm run dev` – in a browser on port 5180, with the local backend (port 5000, or `FXH_API`).
- `npm test` – sign-in and token rules.
- `npm run apk` – signed APK in `release/`. Raise `version` in `package.json` first; Android refuses an older version.

The APK always talks to `https://api.fastxhorizon.com/api/mobile`. Orders are read-only in the app.

## Signing key

`E:\FXH-Android-Tools\signing` holds the key and its password. It is not in Git. Without it no update can be installed over an existing app, so keep a private backup.
