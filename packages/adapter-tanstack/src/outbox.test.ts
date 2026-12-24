import { expect, test, vi } from "vitest";

// The kit's outbox() as the generated apps' tests read it, on mails as nodemailer writes them.
const path: string = "../templates/src/kit/mail.ts";
const LINK = "https://team.example/sign-in?invite=Ab3_-Ab3_-Ab3_-Ab3_-Ab3_-Ab3_-Ab3_-Ab3_-";

const m = vi.hoisted(() => ({ mails: {} as Record<string, string> }));
vi.mock("nodemailer", () => ({ createTransport() {} }));
vi.mock("node:fs", () => ({
  mkdirSync() {},
  writeFileSync() {},
  renameSync() {},
  readdirSync: () => Object.keys(m.mails),
  readFileSync: (file: string) => m.mails[file.split("/").at(-1) ?? ""],
}));
vi.mock("../templates/src/kit/log.server", () => ({ log: { warn() {}, info() {}, error() {} } }));
vi.mock("../templates/src/kit/visitor", () => ({ ownDataDir: () => "/data" }));

const read = async (subject: string, encoding: string, text: string) => {
  m.mails = {
    "one.eml": `From: app@localhost
To: a@example.com
Subject: ${subject}
Message-ID: <one@localhost>
Content-Transfer-Encoding: ${encoding}
MIME-Version: 1.0
Content-Type: text/plain; charset=utf-8

${text}
`,
  };
  const kit = (await import(path)) as { outbox(): Record<string, string>[] };
  return kit.outbox()[0];
};

test("a mail in plain ASCII is read as it stands", async () => {
  const mail = await read("Invitation to A_B =3D", "7bit", `You are invited, 1 =3D 1.\n\n${LINK}`);
  expect(mail).toMatchObject({
    to: "a@example.com",
    subject: "Invitation to A_B =3D",
    text: `You are invited, 1 =3D 1.\n\n${LINK}`,
    messageId: "<one@localhost>",
    replyTo: "",
  });
});

test("signs that only look like an encoded word's stay as written", async () => {
  const mail = await read("Invitation to Tom ?= =? Jerry", "7bit", "Tom ?= =? Jerry");
  expect(mail).toMatchObject({ subject: "Invitation to Tom ?= =? Jerry", text: "Tom ?= =? Jerry" });
});

test("a name with å, ä and ö is read as it was written, in the subject and in the text", async () => {
  const mail = await read(
    "=?UTF-8?Q?Invitation_to_=C3=85l=C3=A4ndska_=C3=A4p?=\n =?UTF-8?Q?pel=C3=B6n?=",
    "quoted-printable",
    `You are invited to =C3=85l=C3=A4ndska =C3=A4ppel=C3=B6n.

https://team.example/sign-in?invite=3DAb3_-Ab3_-Ab3_-Ab3_-Ab3_-Ab3_-Ab3_-Ab=
3_-`,
  );
  expect(mail).toMatchObject({
    subject: "Invitation to Åländska äppelön",
    text: `You are invited to Åländska äppelön.\n\n${LINK}`,
    messageId: "<one@localhost>",
  });
});

test("a mail mostly in other letters is read from base64", async () => {
  const text = `日本語のアプリ\n\n${LINK}`;
  const coded = Buffer.from(text).toString("base64").replace(/.{76}/g, "$&\n");
  const mail = await read(
    "=?UTF-8?Q?Invitation_to_=E6=97=A5?=\n =?UTF-8?Q?=E6=9C=AC?= =?UTF-8?B?6Kqe?=",
    "base64",
    coded,
  );
  expect(mail).toMatchObject({ subject: "Invitation to 日本語", text });
});
