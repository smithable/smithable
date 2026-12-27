import { expect, test, vi } from "vitest";
import { aiDestinations, aiProviders, ask, providersFor, unsaidLocations } from "./ask.js";
import { run } from "./cli.js";
import { localLocation, modelLocation } from "./model-location.js";
import { nextModelHint } from "./model-progress.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

const POLICIES = ["best-available", "eu-only", "local-only", "allow:local,smithable"];
/** The policies of the four that let the one model set up in `env` see the project. */
const allowing = (env: Record<string, string>) =>
  POLICIES.filter(
    (policy) => providersFor({ ...env, SMITHABLE_AI_POLICY: policy }, ".").length > 0,
  );

const far = "https://models.example.com/v1";
const hosted = (url: string, location?: string) => ({
  SMITHABLE_MODEL: "m",
  SMITHABLE_MODEL_URL: url,
  ...(location === undefined ? {} : { SMITHABLE_MODEL_LOCATION: location }),
});
const local = (url: string, location?: string) => ({
  SMITHABLE_LOCAL_MODEL: "m",
  SMITHABLE_LOCAL_URL: url,
  ...(location === undefined ? {} : { SMITHABLE_LOCAL_LOCATION: location }),
});

test.each([
  ["nothing said", hosted(far), ["best-available"]],
  ["an empty word", hosted(far, ""), ["best-available"]],
  ["another word", hosted(far, "us"), ["best-available"]],
  ["a misspelling", hosted(far, "Elsewhere"), ["best-available"]],
  ["a word for the local model only", hosted(far, "local"), ["best-available"]],
  ["eu", hosted(far, "eu"), ["best-available", "eu-only", "allow:local,smithable"]],
  ["elsewhere", hosted(far, "elsewhere"), ["best-available", "allow:local,smithable"]],
  [
    "nothing said of an address known to be in the EU",
    hosted("https://api.eu.mistral.ai/v1"),
    ["best-available", "eu-only", "allow:local,smithable"],
  ],
  [
    "elsewhere said of one",
    hosted("https://api.eu.mistral.ai/v1", "elsewhere"),
    ["best-available", "allow:local,smithable"],
  ],
  ["a remote local address", local(far), ["best-available"]],
  ["a remote local address, misspelt", local(far, "Local"), ["best-available"]],
  ["a remote local address said to be local", local(far, "local"), POLICIES],
  [
    "a remote local address in the EU",
    local(far, "eu"),
    ["best-available", "eu-only", "allow:local,smithable"],
  ],
  [
    "a remote local address elsewhere",
    local(far, "elsewhere"),
    ["best-available", "allow:local,smithable"],
  ],
  ["the local default", { SMITHABLE_LOCAL_MODEL: "m" }, POLICIES],
])("%s: the policies that allow the model", (_what, env, allowed) => {
  expect(allowing(env)).toEqual(allowed);
});

test("only an address that commits to the EU is known to be there", () => {
  expect(modelLocation("https://api.eu.mistral.ai/v1", undefined)).toBe("eu");
  for (const url of [
    "https://api.mistral.ai/v1",
    "http://api.eu.mistral.ai/v1",
    "https://api.eu.mistral.ai.example.com/v1",
    "https://example.com/api.eu.mistral.ai",
    "https://api.eu.mistral.ai@example.com/v1",
    "http://localhost:8000/v1",
    "not an address",
  ])
    expect(modelLocation(url, undefined), url).toBe("unknown");
});

test("a local address is this machine or a private network, or needs its location said", () => {
  for (const url of [
    "http://localhost:11434/v1",
    "http://ollama.localhost/v1",
    "http://127.0.0.1:11434/v1",
    "http://127.9.9.9/v1",
    "http://0.0.0.0:11434/v1",
    "http://[::1]:11434/v1",
    "http://[::ffff:127.0.0.1]/v1",
    "http://10.1.2.3/v1",
    "http://172.31.0.1/v1",
    "http://192.168.1.20:11434/v1",
    "http://[fd00::1]/v1",
    "http://ollama:11434/v1",
    "http://gpu.local/v1",
    "http://host.docker.internal:11434/v1",
  ])
    expect(localLocation(url, undefined), url).toBe("local");
  for (const url of [
    far,
    "http://8.8.8.8/v1",
    "http://172.32.0.1/v1",
    "http://11.0.0.1/v1",
    "http://192.169.1.1/v1",
    "http://[2001:4860:4860::8888]/v1",
    "http://localhost.example.com/v1",
    "http://127.0.0.1.example.com/v1",
    "http://notlocalhost.com/v1",
    "http://localhost@example.com/v1",
    "not an address",
  ])
    expect(localLocation(url, undefined), url).toBe("unknown");
  // What is said wins over the address: a tunnel on this machine may lead anywhere.
  expect(localLocation("http://localhost:11434/v1", "elsewhere")).toBe("elsewhere");
});

test("what is missing is named only where the policy keeps the model out for it", () => {
  const eu = { SMITHABLE_AI_POLICY: "eu-only" };
  expect(unsaidLocations({ ...hosted(far), ...eu }, ".")).toBe(
    "The Smithable model was left out because nothing says where it runs (SMITHABLE_MODEL_LOCATION is not set): set it to eu (it runs in the EU) or elsewhere.",
  );
  expect(unsaidLocations({ ...hosted(far, "us"), ...eu }, ".")).toContain(
    '(SMITHABLE_MODEL_LOCATION is "us")',
  );
  expect(unsaidLocations({ ...local(far), SMITHABLE_AI_POLICY: "local-only" }, ".")).toContain(
    "(SMITHABLE_LOCAL_LOCATION is not set): set it to local (your own machine or network), eu or elsewhere.",
  );
  expect(
    unsaidLocations({ ...hosted(far), SMITHABLE_AI_POLICY: "allow:smithable" }, "."),
  ).toContain("SMITHABLE_MODEL_LOCATION");
  for (const env of [
    hosted(far),
    { ...hosted(far, "elsewhere"), ...eu },
    { ...hosted(far), SMITHABLE_AI_POLICY: "allow:local" },
    eu,
  ])
    expect(unsaidLocations(env, ".")).toBeUndefined();
});

test("a model kept out for its location is sent nothing, and each refusal names the setting", async () => {
  const dir = tempDir("smithable-location-");
  const sent = vi.fn(async (_url: unknown) => Response.json({}));
  vi.stubGlobal("fetch", sent);
  for (const name of ["SMITHABLE_LOCAL_MODEL", "SMITHABLE_FRONTIER", "SMITHABLE_LLM_CACHE"])
    vi.stubEnv(name, undefined);
  for (const [name, value] of Object.entries(hosted(far))) vi.stubEnv(name, value);
  vi.stubEnv("SMITHABLE_MODEL_KEY", "none");
  vi.stubEnv("SMITHABLE_MODEL_LOCATION", undefined);
  vi.stubEnv("SMITHABLE_AI_POLICY", "eu-only");
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  try {
    const made = captureIo();
    const app = `${dir}/app`;
    expect(await run(["content", "a tool library", app, "--yes"], made), made.stderr).toBe(0);
    expect(made.stdout).toContain("starter unchanged");
    expect(made.stdout).toContain("SMITHABLE_MODEL_LOCATION is not set");
    const asked = captureIo();
    expect(await ask(app, asked, "Make it feel more like our harbour", { yes: true })).not.toBe(0);
    expect(`${asked.stdout}${asked.stderr}`).toContain(
      "No model is available under the AI policy: The Smithable model was left out",
    );
    expect(sent.mock.calls.filter(([url]) => String(url).startsWith(far))).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
  const env = { ...hosted(far), SMITHABLE_LOCAL_MODEL: "small", SMITHABLE_AI_POLICY: "eu-only" };
  expect(nextModelHint(providersFor(env, "."), env, ".")).toContain(
    "SMITHABLE_MODEL_LOCATION is not set",
  );
});

test("a remote local model keeps the local model's way of being asked, and is not called this computer", () => {
  expect(aiProviders(local(far, "eu"))[0]).toMatchObject({ tier: "local", location: "eu" });
  expect(aiDestinations({ SMITHABLE_LOCAL_MODEL: "m" }, ".")).toEqual(["a model on this computer"]);
  expect(aiDestinations(local("http://192.168.1.20/v1"), ".")).toEqual([
    "a model on your own network",
  ]);
  expect(aiDestinations(local(far), ".")).toEqual(["the model at models.example.com"]);
});
