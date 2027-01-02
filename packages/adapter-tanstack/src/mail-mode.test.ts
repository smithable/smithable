import { afterEach, beforeEach, expect, test, vi } from "vitest";

// The kit's mail.ts as the generated apps get it, with the transport and the disk stood in.
const path: string = "../templates/src/kit/mail.ts";

const m = vi.hoisted(() => ({
  smtp: [] as unknown[],
  held: [] as string[],
  refuse: undefined as Error | undefined,
  errors: [] as string[],
}));
vi.mock("nodemailer", () => ({
  createTransport: (settings: unknown) => ({
    async sendMail(mail: unknown) {
      if (m.refuse) throw m.refuse;
      if (typeof settings === "object" && settings !== null && "streamTransport" in settings)
        return { messageId: "<one@test>", message: "Subject: x\n\nx" };
      m.smtp.push(mail);
      return {};
    },
  }),
}));
vi.mock("node:fs", () => ({
  mkdirSync() {},
  writeFileSync() {},
  renameSync(_from: string, to: string) {
    m.held.push(to);
  },
  readdirSync: () => [],
  readFileSync: () => "",
}));
vi.mock("../templates/src/kit/log.server", () => ({
  log: { warn() {}, info() {}, error: (said: string) => void m.errors.push(said) },
  markLogged() {},
}));
vi.mock("../templates/src/kit/visitor", () => ({ ownDataDir: () => "/data" }));

type Kit = {
  sendMail(mail: { to: string; subject: string; text: string }): Promise<void>;
  mailMode(): string | undefined;
  mailAddress(): string | undefined;
};
const kit = async () => {
  vi.resetModules();
  return (await import(path)) as Kit;
};
const mail = { to: "someone@example.com", subject: "Hello", text: "Hi" };

beforeEach(() => {
  m.smtp = [];
  m.held = [];
  m.refuse = undefined;
  m.errors = [];
  vi.stubEnv("SMTP_URL", "smtp://user:secret@smtp.example.com:587");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

test("MAIL_MODE unset sends through SMTP as before, and Import names no mode", async () => {
  vi.stubEnv("MAIL_MODE", undefined);
  const k = await kit();
  await k.sendMail(mail);
  expect(m.smtp).toHaveLength(1);
  expect(m.held).toHaveLength(0);
  expect(k.mailMode()).toBeUndefined();
});

test("MAIL_MODE blank, mistyped or outbox holds the mail in the outbox though SMTP is set", async () => {
  const modes = ["", "  ", "outbox", " all", "Testers"];
  for (const mode of modes) {
    vi.stubEnv("MAIL_MODE", mode);
    const k = await kit();
    await k.sendMail(mail);
    expect(m.smtp, mode).toHaveLength(0);
    expect(k.mailMode(), mode).toBe("held");
  }
  expect(m.held).toHaveLength(modes.length);
  expect(m.held.every((f) => f.startsWith("/data/mail/outbox/") && f.endsWith(".eml"))).toBe(true);
});

test("MAIL_MODE testers or all sends; an SMTP_URL that is no address holds the mail, as Import says", async () => {
  for (const mode of ["testers", "all"]) {
    vi.stubEnv("MAIL_MODE", mode);
    vi.stubEnv("SMTP_URL", "smtp://user:secret@smtp.example.com:587");
    let k = await kit();
    await k.sendMail(mail);
    expect(m.smtp, mode).toHaveLength(1);
    expect(k.mailMode(), mode).toBe(mode);
    vi.stubEnv("SMTP_URL", "not an address");
    k = await kit();
    expect(k.mailMode(), mode).toBe("held");
    await k.sendMail(mail);
    expect(m.smtp, mode).toHaveLength(1);
    m.smtp = [];
  }
  expect(m.held).toHaveLength(2);
});

test("quotes round the whole of MAIL_FROM come off, as a shell would take them; any others stay", async () => {
  const k = await kit();
  for (const [set, from] of [
    ['"Acme <a@b.example>"', "Acme <a@b.example>"],
    ["'a@b.example' ", "a@b.example"],
    ['"Acme, Inc." <a@b.example>', '"Acme, Inc." <a@b.example>'],
    [undefined, "app@localhost"],
  ]) {
    vi.stubEnv("MAIL_FROM", set);
    await k.sendMail(mail);
    expect(m.smtp.at(-1)).toMatchObject({ from });
  }
});

test("the address of MAIL_FROM is the mailbox alone, also beside a name with an @ in it", async () => {
  const k = await kit();
  for (const [set, address] of [
    ['"Support@Acme" <support@acme.example>', "support@acme.example"],
    ["Acme < support@acme.example >", "support@acme.example"],
    ["support@acme.example", "support@acme.example"],
    ["support@acme.example (Support@Work)", "support@acme.example"],
    [undefined, undefined],
  ]) {
    vi.stubEnv("MAIL_FROM", set);
    expect(k.mailAddress()).toBe(address);
  }
});

test("a sender the library refuses is named in the log by its setting, sent or held", async () => {
  const k = await kit();
  const refusal = (said: string) => Object.assign(new Error(said), { code: "EENVELOPE" });
  for (const mode of ["all", "outbox"]) {
    vi.stubEnv("MAIL_MODE", mode);
    m.refuse = refusal('Invalid sender "Acme @ Work <a@b.example>"');
    await expect(k.sendMail(mail)).rejects.toThrow("Invalid sender");
    expect(m.errors.splice(0)).toEqual([expect.stringContaining("MAIL_FROM is not a sender")]);
    m.refuse = refusal("Can't send mail - none of the recipients is a valid address");
    await expect(k.sendMail(mail)).rejects.toThrow("recipients");
    expect(m.errors).toEqual([]);
  }
});
