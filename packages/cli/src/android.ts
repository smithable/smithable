// `smithable android [dir] --url <address>`: an ordinary Android project in android/ that opens the
// published app full screen in the phone's own browser (a Trusted Web Activity), so sign-in, uploads
// and push are the browser's. It is written once and is the owner's from then on. The browser hides
// its address bar once the site names the app's signing certificate: `--fingerprint` writes that
// proof, public/.well-known/assetlinks.json, which goes out with the next publish.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { appMark, pushEntries } from "@smithable/adapter-tanstack";
import { ANDROID_VERSIONS } from "./android-versions.js";
import type { Io } from "./io.js";
import { changeTree } from "./tree-files.js";
import { loadSpec } from "./validate.js";

/** Android 8, the first with adaptive icons. */
const MIN_SDK = 26;

const LINKS = "public/.well-known/assetlinks.json";
const BUILD = "android/app/build.gradle.kts";

export function android(
  dir: string,
  io: Io,
  options: { url?: string; id?: string; fingerprints?: string },
): number {
  if (options.fingerprints && !options.url) return prove(dir, io, options.fingerprints);
  if (!options.url || options.fingerprints) {
    io.err(
      "android needs --url <the published app's https address>, or after that --fingerprint <SHA-256>.\n",
    );
    return 2;
  }
  const site = siteOf(options.url);
  if (!site) {
    io.err(
      `--url is the address people open the published app at, on a domain and with nothing after it (https://app.example.com), not "${options.url}".\n`,
    );
    return 2;
  }
  const id = options.id ?? packageFrom(site.hostname);
  if (!isPackage(id)) {
    io.err(
      `--package is two or more parts of a-z, 0-9 and _ with a dot between, each starting with a letter (com.example.app), not "${id}".\n`,
    );
    return 2;
  }
  if (existsSync(join(dir, "android"))) {
    io.err("android/ is there already, and is yours to change. Remove it to have it made again.\n");
    return 1;
  }
  const { ir, auth, ux, content, themes } = loadSpec(dir, io);
  if (!ir) return 1;
  const mark = appMark(ir, {
    ...(ux ? { ux } : {}),
    ...(content ? { content } : {}),
    ...(themes ? { themes } : {}),
  });
  changeTree(
    Object.entries(
      androidProject(ir.app.name, site, id, mark, pushEntries(ir, auth).length > 0),
    ).map(([path, data]) => ({ path: join(dir, "android", path), data, fresh: true })),
  );
  io.out(
    `Wrote android/, an Android project named ${id} that opens ${site.origin}. The name cannot change once the app is in Google Play.\n\nandroid/README.md says how to build and sign it. Then, with the signing certificate's SHA-256:\n\n  smithable android --fingerprint <SHA-256>\n`,
  );
  return 0;
}

/** The site's origin: https, on a domain, with no path of its own. */
function siteOf(text: string): URL | undefined {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }
  const bare = url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password;
  const domain = /^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(url.hostname);
  return url.protocol === "https:" && bare && domain ? url : undefined;
}

// A package's part may not be a word of Java's.
const JAVA = new Set(
  "abstract assert boolean break byte case catch char class const continue default do double else enum extends false final finally float for goto if implements import instanceof int interface long native new null package private protected public return short static strictfp super switch synchronized this throw throws transient true try void volatile while".split(
    " ",
  ),
);

const isPackage = (id: string) =>
  id.includes(".") &&
  id.split(".").every((part) => /^[a-zA-Z][a-zA-Z0-9_]*$/.test(part) && !JAVA.has(part));

/** app.my-shop.com as com.my_shop.app. */
const packageFrom = (host: string) =>
  host
    .split(".")
    .reverse()
    .map((part) => part.replace(/-/g, "_"))
    .map((part) => (/^[a-z]/.test(part) ? part : `a${part}`))
    .map((part) => (JAVA.has(part) ? `${part}_` : part))
    .join(".");

interface Statement {
  relation?: string[];
  target?: { namespace?: string; package_name?: string; sha256_cert_fingerprints?: string[] };
}

/** Names the app's signing certificates on the site, beside whatever the file says already. */
function prove(dir: string, io: Io, given: string): number {
  const build = join(dir, BUILD);
  const id = existsSync(build)
    ? /applicationId\s*=\s*"([^"]+)"/.exec(readFileSync(build, "utf8"))?.[1]
    : undefined;
  if (!id) {
    io.err(`No applicationId in ${BUILD}: run smithable android --url <address> first.\n`);
    return 1;
  }
  const fingerprints: string[] = [];
  for (const text of given.split(",")) {
    const hex = text.trim().replace(/:/g, "").toUpperCase();
    if (!/^[0-9A-F]{64}$/.test(hex)) {
      io.err(`"${text.trim()}" is not a SHA-256 fingerprint: 32 bytes in hex (14:6D:E9:…).\n`);
      return 2;
    }
    fingerprints.push((hex.match(/../g) as string[]).join(":"));
  }
  const file = join(dir, LINKS);
  let statements: Statement[] = [];
  if (existsSync(file))
    try {
      statements = JSON.parse(readFileSync(file, "utf8"));
      if (!Array.isArray(statements)) throw new Error("not a list");
    } catch {
      io.err(`${LINKS} is not a list of statements in JSON. Mend or remove it first.\n`);
      return 1;
    }
  const relation = "delegate_permission/common.handle_all_urls";
  const own = statements.find(
    (s) => s?.target?.package_name === id && s.relation?.includes(relation),
  );
  if (own?.target)
    own.target.sha256_cert_fingerprints = [
      ...new Set([...(own.target.sha256_cert_fingerprints ?? []), ...fingerprints]),
    ];
  else
    statements.push({
      relation: [relation],
      target: {
        namespace: "android_app",
        package_name: id,
        sha256_cert_fingerprints: [...new Set(fingerprints)],
      },
    });
  changeTree([{ path: file, data: `${JSON.stringify(statements, null, 2)}\n` }]);
  io.out(`Wrote ${LINKS} for ${id}. Commit it and publish the app: the phone reads it there.\n`);
  return 0;
}

const xml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A text as an Android string resource: quotes, a backslash and a leading @ or ? escaped. */
const resource = (text: string) =>
  xml(text.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/"/g, '\\"')).replace(
    /^[@?]/,
    "\\$&",
  );

const vector = (
  size: number,
  path: string,
  color: string,
) => `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="${size}dp"
    android:height="${size}dp"
    android:viewportWidth="${size}"
    android:viewportHeight="${size}">
    <path android:fillColor="${color}" android:pathData="${path}" />
</vector>
`;

/** The project's files, by their path in android/. */
export function androidProject(
  name: string,
  site: URL,
  id: string,
  mark: ReturnType<typeof appMark>,
  /** Whether the app sends push notifications: only then does the project ask to show them. */
  push: boolean,
): Record<string, string> {
  const statement = JSON.stringify([
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: { namespace: "web", site: site.origin },
    },
  ]);
  return {
    ".gitignore": `.gradle
build
local.properties
.idea
# The signing key: whoever has it can publish as you.
*.jks
*.keystore
`,
    "settings.gradle.kts": `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "${id}"
include(":app")
`,
    "build.gradle.kts": `plugins {
    id("com.android.application") version "${ANDROID_VERSIONS.gradlePlugin}" apply false
}
`,
    "gradle.properties": "android.useAndroidX=true\n",
    "gradle/wrapper/gradle-wrapper.properties": `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-${ANDROID_VERSIONS.gradle}-bin.zip
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`,
    "app/build.gradle.kts": `plugins {
    id("com.android.application")
}

android {
    namespace = "${id}"
    compileSdk = ${ANDROID_VERSIONS.targetSdk}

    defaultConfig {
        applicationId = "${id}"
        minSdk = ${MIN_SDK}
        targetSdk = ${ANDROID_VERSIONS.targetSdk}
        // One higher for every version sent to Google Play.
        versionCode = 1
        versionName = "1.0"
    }
}

dependencies {
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:${ANDROID_VERSIONS.browserHelper}")
}
`,
    "app/src/main/AndroidManifest.xml": `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
${
  push
    ? `
    <!-- Asked for only when someone turns a notification on in the app. -->
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
`
    : ""
}
    <application
        android:allowBackup="false"
        android:icon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:theme="@style/Theme.App">

        <!-- The app's half of the proof; the site's is /.well-known/assetlinks.json. -->
        <meta-data
            android:name="asset_statements"
            android:resource="@string/asset_statements" />

        <activity
            android:name="com.google.androidbrowserhelper.trusted.LauncherActivity"
            android:exported="true">
            <meta-data
                android:name="android.support.customtabs.trusted.DEFAULT_URL"
                android:value="${site.origin}/" />
            <meta-data
                android:name="android.support.customtabs.trusted.STATUS_BAR_COLOR"
                android:resource="@color/ground" />
            <meta-data
                android:name="android.support.customtabs.trusted.NAVIGATION_BAR_COLOR"
                android:resource="@color/ground" />
            <meta-data
                android:name="android.support.customtabs.trusted.STATUS_BAR_COLOR_DARK"
                android:resource="@color/ground_dark" />
            <meta-data
                android:name="android.support.customtabs.trusted.NAVIGATION_BAR_COLOR_DARK"
                android:resource="@color/ground_dark" />
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
            <!-- A link to the site opens in the app, once the proof holds. -->
            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" android:host="${site.hostname}" />
            </intent-filter>
        </activity>
${
  push
    ? `
        <!-- The site's push notifications, shown as the app's own. -->
        <service
            android:name="com.google.androidbrowserhelper.trusted.DelegationService"
            android:exported="true">
            <meta-data
                android:name="android.support.customtabs.trusted.SMALL_ICON"
                android:resource="@drawable/ic_notification" />
            <intent-filter>
                <action android:name="android.support.customtabs.trusted.TRUSTED_WEB_ACTIVITY_SERVICE" />
                <category android:name="android.intent.category.DEFAULT" />
            </intent-filter>
        </service>
        <activity android:name="com.google.androidbrowserhelper.trusted.NotificationPermissionRequestActivity" />
`
    : ""
}    </application>
</manifest>
`,
    "app/src/main/res/values/strings.xml": `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${resource(name)}</string>
    <string name="asset_statements" translatable="false">${resource(statement)}</string>
</resources>
`,
    "app/src/main/res/values/colors.xml": `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="tile">${mark.tile}</color>
    <color name="ground">${mark.light}</color>
    <color name="ground_dark">${mark.dark}</color>
</resources>
`,
    "app/src/main/res/values/styles.xml": `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.App" parent="android:Theme.Translucent.NoTitleBar" />
</resources>
`,
    "app/src/main/res/mipmap-anydpi/ic_launcher.xml": `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/tile" />
    <foreground android:drawable="@drawable/ic_foreground" />
    <monochrome android:drawable="@drawable/ic_foreground" />
</adaptive-icon>
`,
    // Of 108, a launcher shows the middle 72 and promises only a circle of 66.
    "app/src/main/res/drawable/ic_foreground.xml": vector(108, mark.path(108, 44), mark.ink),
    ...(push
      ? {
          "app/src/main/res/drawable/ic_notification.xml": vector(24, mark.path(24, 20), "#ffffff"),
        }
      : {}),
    "README.md": `# ${name} for Android

This project opens ${site.origin} full screen in the phone's own browser (a Trusted Web Activity). What people see is the published app, so a change to it needs no new Android version. The project is an ordinary one and yours to change; nothing writes to it again.

## Build it

Open this folder in Android Studio, let it finish loading, and run it on a phone. Without Android Studio: with a JDK, the Android SDK and Gradle ${ANDROID_VERSIONS.gradle}, \`gradle assembleDebug\` writes \`app/build/outputs/apk/debug/app-debug.apk\`.

Until the proof below is published, the phone shows the browser's address bar above the app.

## Sign it

For Google Play, choose Build > Generate Signed App Bundle in Android Studio and make a key when it asks. Keep the key and its password somewhere safe, and out of Git.

## Prove that the site is yours

The phone hides the address bar when the site names the certificate the app is signed with. In the app's own folder (the one above this):

\`\`\`sh
smithable android --fingerprint <SHA-256>
\`\`\`

It writes \`${LINKS}\`. Commit it and publish the app. Which fingerprint:

- **From Google Play:** Play signs the app again with a key of its own. The SHA-256 is in Play Console, with the app's signing settings, as the "App signing key certificate".
- **Installed by hand:** \`keytool -list -v -keystore <your key>\` prints it. For a debug build the key is \`~/.android/debug.keystore\`, with the password \`android\`.

Several are given with a comma between, or one run at a time: each is added to those there.

${
  push
    ? ""
    : `## If the app sends push notifications later

It sent none when this project was made, so the project does not ask to show any. Move \`android/\` aside and run \`smithable android --url ${site.origin} --package ${id}\` again: the new project has the notification permission and the parts that show them, to copy over.

`
}## Before Google Play

- Publish from your own developer account.
- A new personal account needs a closed test first, with 12 testers for 14 days.
- Raise \`versionCode\` in \`app/build.gradle.kts\` for every version you send.

## Renew the versions

Nothing renews the versions in this project, and Google Play raises the target SDK it accepts every year, usually at the end of August ([what it asks for now](https://developer.android.com/google/play/requirements/target-sdk)). Before you send a new version:

- **Target SDK:** raise \`compileSdk\` and \`targetSdk\` in \`app/build.gradle.kts\`. A newer one may need a newer Android Gradle plugin.
- **Android Gradle plugin and Gradle:** Tools > AGP Upgrade Assistant in Android Studio raises both. By hand they are in \`build.gradle.kts\` and \`gradle/wrapper/gradle-wrapper.properties\`; [the plugin's page](https://developer.android.com/build/releases/about-agp) says which Gradle and which SDK go with it.
- **Browser helper:** \`androidbrowserhelper\` in \`app/build.gradle.kts\`; Android Studio marks it when a newer one is out.

Then build it and try it on a phone.
`,
  };
}
