import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { ANDROID_VERSIONS } from "./android-versions.js";
import { run } from "./cli.js";
import { tempDir } from "./test-dir.js";

/** Runs `smithable android` in an app of this name; what it said, and its files. */
function project(name = "Harbour Kiosk", push = false) {
  const dir = tempDir("android-");
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: 0.1\napp: { name: ${JSON.stringify(name)} }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  items: { crud: Item }\n${push ? "outgoing:\n  itemIn: { when: Item created, to: push, recipient: admin }\n" : ""}`,
  );
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    push
      ? "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles: { admin: {} }\n"
      : "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [items], read: [Item] }\n",
  );
  const android = async (...args: string[]) => {
    const said: string[] = [];
    const say = (text: string) => {
      said.push(text);
    };
    const status = await run(["android", "--dir", dir, ...args], { out: say, err: say });
    return { status, said: said.join("") };
  };
  return { dir, android, read: (path: string) => readFileSync(join(dir, path), "utf8") };
}

const FIRST = Array(32).fill("AB").join(":");
const SECOND = Array(32).fill("0C").join(":");
const LINKS = "public/.well-known/assetlinks.json";

test.each([false, true])(
  "writes a project that opens the app's address, named from it, once (push: %s)",
  async (push) => {
    const { android, read } = project(`Anna's "Fish & Chips"`, push);
    const first = await android("--url", "https://app.my-shop.com/");
    expect(first.status, first.said).toBe(0);
    expect(read("android/app/build.gradle.kts")).toContain('applicationId = "com.my_shop.app"');
    const { gradle, gradlePlugin, browserHelper, targetSdk } = ANDROID_VERSIONS;
    const wrapper = read("android/gradle/wrapper/gradle-wrapper.properties");
    expect(wrapper).toContain(`/gradle-${gradle}-bin.zip`);
    expect(read("android/build.gradle.kts")).toContain(`version "${gradlePlugin}"`);
    const app = read("android/app/build.gradle.kts");
    expect(app).toContain(`:androidbrowserhelper:${browserHelper}"`);
    expect(app).toContain(`compileSdk = ${targetSdk}\n`);
    expect(app).toContain(`targetSdk = ${targetSdk}\n`);
    expect(read("android/README.md")).toContain("## Renew the versions");
    const manifest = read("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain('android:value="https://app.my-shop.com/"');
    expect(manifest).toContain('android:host="app.my-shop.com"');
    const strings = read("android/app/src/main/res/values/strings.xml");
    expect(strings).toContain(">Anna\\'s \\&quot;Fish &amp; Chips\\&quot;<");
    expect(read("android/.gitignore")).toContain("*.jks");
    // Every tag that opens closes, in each XML file.
    const res = "android/app/src/main/res";
    for (const path of [
      "android/app/src/main/AndroidManifest.xml",
      ...["strings", "colors", "styles"].map((f) => `${res}/values/${f}.xml`),
      `${res}/mipmap-anydpi/ic_launcher.xml`,
      `${res}/drawable/ic_foreground.xml`,
      ...(push ? [`${res}/drawable/ic_notification.xml`] : []),
    ]) {
      const open: string[] = [];
      // The file piece by piece: a comment or the first line, a tag, text, or a stray < or >.
      const pieces = read(path).matchAll(
        /<!--.*?-->|<\?xml .*?\?>|<(\/?)([\w-]+)(?:\s+[\w:-]+="[^"<]*")*\s*(\/?)>|[^<>]+|[<>]/gs,
      );
      for (const [piece, end, tag, self] of pieces) {
        expect(piece, path).not.toMatch(/^[<>]$/);
        if (end) expect(open.pop(), path).toBe(tag);
        else if (tag && !self) open.push(tag);
      }
      expect(open, path).toEqual([]);
    }

    const again = await android("--url", "https://other.example.com");
    expect(again.status).toBe(1);
    expect(again.said).toContain("yours to change");
    expect(read("android/app/src/main/AndroidManifest.xml")).toBe(manifest);
  },
);

test("the project asks to show notifications only when the app sends any", async () => {
  const parts = [
    "POST_NOTIFICATIONS",
    "DelegationService",
    "NotificationPermissionRequestActivity",
  ];
  for (const push of [false, true]) {
    const { dir, android, read } = project("Harbour", push);
    const made = await android("--url", "https://app.example.com");
    expect(made.status, made.said).toBe(0);
    const manifest = read("android/app/src/main/AndroidManifest.xml");
    for (const part of parts) expect(manifest.includes(part), part).toBe(push);
    const icon = "android/app/src/main/res/drawable/ic_notification.xml";
    expect(existsSync(join(dir, icon))).toBe(push);
    expect(read("android/README.md").includes("push notifications later")).toBe(!push);
  }
});

test("a package takes no word of Java's and starts no part with a digit; its own name is checked", async () => {
  const { android, read } = project();
  expect((await android("--url", "https://new.24seven.com")).status).toBe(0);
  expect(read("android/app/build.gradle.kts")).toContain('applicationId = "com.a24seven.new_"');
  const other = project();
  for (const id of ["shop", "com.new.shop", "com.my-shop", 'com.x"y'])
    expect((await other.android("--url", "https://a.example.com", "--package", id)).status).toBe(2);
  expect(existsSync(join(other.dir, "android"))).toBe(false);
});

test("an address that is not a site's own https address is refused", async () => {
  const { dir, android } = project();
  for (const url of [
    "http://app.example.com",
    "https://localhost:3000",
    "https://10.0.0.2",
    "https://app.example.com/orders",
    "app.example.com",
  ])
    expect((await android("--url", url)).status, url).toBe(2);
  expect((await android()).status).toBe(2);
  expect(existsSync(join(dir, "android"))).toBe(false);
});

test("the proof names each signing certificate once, beside what the file says already", async () => {
  const { dir, android, read } = project();
  expect((await android("--fingerprint", FIRST)).said).toContain("run smithable android --url");
  await android("--url", "https://app.example.com");
  expect((await android("--fingerprint", "AB:CD")).status).toBe(2);
  expect(existsSync(join(dir, LINKS))).toBe(false);

  const other = { relation: ["x"], target: { namespace: "web", site: "https://b.example.com" } };
  mkdirSync(join(dir, "public/.well-known"), { recursive: true });
  writeFileSync(join(dir, LINKS), JSON.stringify([other]));
  expect((await android("--fingerprint", FIRST)).status).toBe(0);
  // Without colons and in lower case it is the same certificate.
  expect(
    (await android("--fingerprint", `${FIRST.replace(/:/g, "").toLowerCase()}, ${SECOND}`)).status,
  ).toBe(0);
  expect(JSON.parse(read(LINKS))).toEqual([
    other,
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: "com.example.app",
        sha256_cert_fingerprints: [FIRST, SECOND],
      },
    },
  ]);

  writeFileSync(join(dir, LINKS), "{}");
  expect((await android("--fingerprint", FIRST)).status).toBe(1);
  expect(read(LINKS)).toBe("{}");
});
