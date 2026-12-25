import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import {
  deploy,
  incomingWarnings,
  mailWarning,
  passedSettings,
  targetLimits,
  targetWarnings,
} from "./deploy.js";
import type { Io } from "./io.js";
import { tempDir } from "./test-dir.js";

test("deploying an app with email sign-in and no mail settings warns that no code reaches anyone", () => {
  const dir = tempDir("deploy-");
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\n",
  );
  expect(mailWarning(dir, {})).toContain("email sign-in needs mail settings");
  expect(mailWarning(dir, { SMTP_URL: "smtp://x" })).toBeUndefined();
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n",
  );
  expect(mailWarning(dir, {})).toBeUndefined();
});

test("deploying an app whose outgoing target is not set names its missing settings", () => {
  const dir = tempDir("deploy-");
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: 0.1
app: { name: Status }
models:
  Incident:
    fields:
      title: string!
outgoing:
  incidentOpened:
    when: Incident created
    to: statusFeed
pages:
  incidents: { crud: Incident }
`,
  );
  expect(targetWarnings(dir, {})).toEqual([
    "Warning: the outgoing target statusFeed is not set (OUTGOING_STATUSFEED_URL, OUTGOING_STATUSFEED_SECRET): its calls wait in the outbox until it is.",
  ]);
  expect(
    targetWarnings(dir, {
      OUTGOING_STATUSFEED_URL: "https://feed.example/hook",
      OUTGOING_STATUSFEED_SECRET: "s",
    }),
  ).toEqual([]);
  // Its limits reach the app, one that is empty too: it lets nothing through.
  expect(targetLimits(dir, {})).toEqual([]);
  expect(targetLimits(dir, { OUTGOING_STATUSFEED_ONLY: "", OUTGOING_OTHER_SINCE: "x" })).toEqual([
    "OUTGOING_STATUSFEED_ONLY",
  ]);
});

test("an incoming entry's secret and Ask's settings reach the app, and a missing secret is named", () => {
  const dir = tempDir("deploy-");
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: 0.1
app: { name: Status }
models:
  Incident:
    fields:
      title: string!
incoming:
  monitorDown:
    create: Incident
    set: { title: "{monitor.name} is down" }
pages:
  incidents: { crud: Incident }
`,
  );
  const env = {
    INCOMING_MONITORDOWN_SECRET: "in",
    INCOMING_OTHER_SECRET: "x",
    ASSISTANT_URL: "https://ai.example",
    ASSISTANT_KEY: "key",
    ASSISTANT_MODEL: "small",
    ASSISTANT_EU: "1",
    MAIL_FROM: "",
    SOMETHING_ELSE: "y",
  };
  // By name only, and never one the app does not know.
  expect(passedSettings(dir, env).sort()).toEqual([
    "ASSISTANT_EU",
    "ASSISTANT_KEY",
    "ASSISTANT_MODEL",
    "ASSISTANT_URL",
    "INCOMING_MONITORDOWN_SECRET",
  ]);
  expect(incomingWarnings(dir, env)).toEqual([]);
  expect(incomingWarnings(dir, {})).toEqual([
    "Warning: the incoming entry monitorDown has no secret (INCOMING_MONITORDOWN_SECRET): it refuses every call until it is set.",
  ]);
});

/** Runs the compose target beside an .env with this text (none when undefined). */
async function composed(env?: string) {
  const dir = tempDir("deploy-");
  writeFileSync(join(dir, "package.json"), '{ "name": "status" }');
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\napp: { name: Status }\n");
  const path = join(dir, ".env");
  if (env !== undefined) writeFileSync(path, env);
  let said = "";
  const say = (text: string) => {
    said += text;
  };
  const exit = await deploy(dir, { out: say, err: say } as Io, { target: "compose", port: 8411 });
  expect(exit).toBe(0);
  return { path, said, text: readFileSync(path, "utf8") };
}
const SECRET = /^BETTER_AUTH_SECRET=([\w-]{43})$/m;
const ADDRESS = /^BETTER_AUTH_URL=http:\/\/localhost:8411$/m;

test("the compose target makes an .env only its owner reads, and prints no secret", async () => {
  const { path, said, text } = await composed();
  expect(text).toMatch(ADDRESS);
  const secret = SECRET.exec(text)?.[1];
  expect(secret).toBeDefined();
  expect(said).not.toContain(secret);
  expect(statSync(path).mode & 0o777).toBe(0o600);
});

test("the compose target adds what an .env lacks and keeps its lines", async () => {
  // No line end after the last line: what is added starts a line of its own.
  const before = "GOOGLE_CLIENT_ID=id\nGOOGLE_CLIENT_SECRET=google";
  const { said, text } = await composed(before);
  expect(text.startsWith(`${before}\n`)).toBe(true);
  expect(text).toMatch(SECRET);
  expect(text).toMatch(ADDRESS);
  expect(said).toContain("added there: BETTER_AUTH_SECRET and BETTER_AUTH_URL");
  expect(said).not.toContain(SECRET.exec(text)?.[1]);
  expect(said).not.toContain("google");
});

test("the compose target never changes or prints a value an .env has", async () => {
  for (const both of [
    "BETTER_AUTH_SECRET=mine\nBETTER_AUTH_URL=https://app.example\n",
    "export BETTER_AUTH_SECRET='mine'\r\nBETTER_AUTH_URL: https://app.example\r\n",
    // To Compose a # after the sign is the value's own.
    "BETTER_AUTH_SECRET=#mine\nBETTER_AUTH_URL = https://app.example\n",
    // A name alone: Compose takes it from the shell.
    "BETTER_AUTH_SECRET\nBETTER_AUTH_URL\n",
  ]) {
    const { said, text } = await composed(both);
    expect(text).toBe(both);
    expect(said).toContain("is as it was");
    expect(said).not.toContain("mine");
  }
  const one = await composed("BETTER_AUTH_SECRET=mine\n");
  expect(one.text).toMatch(/^BETTER_AUTH_SECRET=mine\n/);
  expect(one.text.match(/BETTER_AUTH_SECRET/g)).toHaveLength(1);
  expect(one.text).toMatch(ADDRESS);
  expect(one.said).toContain("added there: BETTER_AUTH_URL;");
});

test("a name with nothing after it, or in a comment, is no value", async () => {
  for (const none of [
    "BETTER_AUTH_SECRET=\nBETTER_AUTH_URL=\n",
    "BETTER_AUTH_SECRET=\"\"\nBETTER_AUTH_URL='' \n",
    "# BETTER_AUTH_SECRET=mine\n# BETTER_AUTH_URL=https://app.example\n",
    "MY_BETTER_AUTH_SECRET=other\nBETTER_AUTH_URL_OLD=other\n",
  ]) {
    const { text } = await composed(none);
    expect(text.startsWith(none)).toBe(true);
    expect(text).toMatch(SECRET);
    expect(text).toMatch(ADDRESS);
  }
});
