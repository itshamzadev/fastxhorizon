/**
 * Builds the signed APK: npm run apk
 *
 * Tools and the signing key live in FXH_ANDROID_TOOLS (default
 * E:\FXH-Android-Tools), outside the repository. Android accepts an update
 * only when it is signed with the same key, so keep a copy of `signing`.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const tools = process.env.FXH_ANDROID_TOOLS || 'E:\\FXH-Android-Tools';
const java = process.env.JAVA_HOME || 'C:\\Program Files\\Android\\openjdk\\jdk-21.0.8';
const signing = path.join(tools, 'signing');
const properties = path.join(signing, 'signing.properties');
const run = (file, args, options) => execFileSync(file, args, { stdio: 'inherit', ...options });

if (!existsSync(properties)) {
  const store = path.join(signing, 'fxh-admin.keystore');
  if (existsSync(store)) throw new Error(`${store} exists without its signing.properties. Restore that file from the backup.`);
  mkdirSync(signing, { recursive: true });
  const password = randomBytes(24).toString('hex');
  run(path.join(java, 'bin', 'keytool.exe'), [
    '-genkeypair', '-keystore', store, '-storetype', 'PKCS12', '-storepass:env', 'FXH_STORE_PASSWORD', '-alias', 'fxh-admin',
    '-keyalg', 'RSA', '-keysize', '4096', '-validity', '10950', '-dname', 'CN=FASTXHORIZON Admin, O=FASTXHORIZON (PRIVATE) LIMITED, C=PK',
  ], { env: { ...process.env, FXH_STORE_PASSWORD: password } });
  writeFileSync(properties, `storeFile=${store.replaceAll('\\', '/')}\nstorePassword=${password}\nkeyAlias=fxh-admin\n`);
}

const node = (script, ...args) => run(process.execPath, [path.join(root, 'node_modules', script), ...args], { cwd: root });
node('vite/bin/vite.js', 'build');
node('@capacitor/cli/bin/capacitor', 'sync', 'android');
const android = path.join(root, 'android');
run(path.join(java, 'bin', 'java.exe'), ['-classpath', path.join(android, 'gradle', 'wrapper', 'gradle-wrapper.jar'), 'org.gradle.wrapper.GradleWrapperMain', 'assembleRelease', '--console=plain', '-q'], {
  cwd: android,
  env: { ...process.env, JAVA_HOME: java, ANDROID_HOME: path.join(tools, 'sdk'), GRADLE_USER_HOME: path.join(tools, 'gradle'), FXH_SIGNING_FILE: properties },
});

const { version } = JSON.parse(readFileSync(path.join(root, 'package.json')));
mkdirSync(path.join(root, 'release'), { recursive: true });
const apk = path.join(root, 'release', `FASTXHORIZON-Admin-${version}.apk`);
copyFileSync(path.join(android, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'), apk);
console.log(`APK: ${apk}`);
