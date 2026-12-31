// One change's model calls under one id (hosted service only). The service asks once, before the first
// call, whether the account's credit is enough; a change that has begun is then finished even when the
// credit runs out on the way. Anywhere else, and with a service that does not know changes, the calls
// go as they always did.
import { PausedError, type Provider, pausedOf } from "@smithable/ai";
import { hostedLevel } from "./hosted-level.js";
import { modelKey } from "./secrets.js";

/** How long a change waits for another of the same account before it gives up. */
const LONGEST_TURN = 10 * 60_000;

export interface OneChange {
  /** The same providers; the hosted model's first call opens the change, and each carries its id. */
  providers: (providers: Provider[]) => Provider[];
  /** Ends the change, so the account's next one need not wait. Never throws. */
  end: () => Promise<void>;
}

export function oneChange(
  kind: "change" | "first build",
  {
    env = process.env,
    request = fetch,
    sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  }: {
    env?: NodeJS.ProcessEnv;
    request?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): OneChange {
  const key = env.SMITHABLE_MODEL_KEY ?? modelKey();
  if (!hostedLevel(env) || !env.SMITHABLE_MODEL_URL || !key)
    return { providers: (providers) => providers, end: async () => {} };
  const address = `${env.SMITHABLE_MODEL_URL.replace(/\/$/, "")}/changes`;
  const post = (url: string, body: object) =>
    request(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  const open = async (): Promise<string | undefined> => {
    for (let waited = 0; ; ) {
      const answer = await post(address, { kind }).catch(() => undefined);
      const text = (await answer?.text().catch(() => "")) ?? "";
      if (answer?.status === 200) {
        const { id } = JSON.parse(text) as { id?: unknown };
        return typeof id === "string" ? id : undefined;
      }
      const paused = answer?.status === 402 ? pausedOf(text) : undefined;
      if (paused) throw new PausedError(paused);
      // Not a service with changes, or an account without them: the calls are counted one by one.
      if (answer?.status !== 409) return undefined;
      if (waited >= LONGEST_TURN)
        throw new Error("Another change of yours is still being made. Try again when it is done.");
      const pause =
        Math.min(30, Math.max(1, Number(answer.headers.get("retry-after")) || 2)) * 1000;
      await sleep(pause);
      waited += pause;
    }
  };
  // Asked once, by the first call; a refusal is every later call's answer too.
  let opened: Promise<string | undefined> | undefined;
  return {
    providers: (providers) =>
      providers.map((provider) =>
        provider.name !== "smithable"
          ? provider
          : {
              ...provider,
              complete: async (asked) => {
                opened ??= open();
                const change = await opened;
                return provider.complete(change ? { ...asked, change } : asked);
              },
            },
      ),
    end: async () => {
      const id = await opened?.catch(() => undefined);
      // One the service does not hear of ends by itself when it has been quiet.
      if (id) await post(`${address}/${id}/end`, {}).catch(() => {});
    },
  };
}
