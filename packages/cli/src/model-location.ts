import { BlockList, isIP } from "node:net";
import type { Location } from "@smithable/ai";

/** Addresses whose provider commits to processing in the EU, so their location need not be said. */
const IN_THE_EU = ["api.eu.mistral.ai"];

const loopback = new BlockList();
loopback.addSubnet("127.0.0.0", 8);
loopback.addAddress("0.0.0.0");
loopback.addAddress("::1", "ipv6");

const ownNetwork = new BlockList();
ownNetwork.addSubnet("10.0.0.0", 8);
ownNetwork.addSubnet("172.16.0.0", 12);
ownNetwork.addSubnet("192.168.0.0", 16);
ownNetwork.addSubnet("169.254.0.0", 16);
ownNetwork.addSubnet("fc00::", 7, "ipv6");
ownNetwork.addSubnet("fe80::", 10, "ipv6");

const hostOf = (url: string) =>
  URL.parse(url)
    ?.hostname.replace(/^\[|\]$/g, "")
    .replace(/\.$/, "") ?? "";

const within = (list: BlockList, host: string) => {
  const family = isIP(host);
  return family !== 0 && list.check(host, family === 6 ? "ipv6" : "ipv4");
};

/** Whether an address is this machine, by its number or its name; no name is looked up. */
export function onThisMachine(url: string): boolean {
  const host = hostOf(url);
  return /(^|\.)localhost$/.test(host) || within(loopback, host);
}

/**
 * Whether an address is on a private network: a private number, a name without a dot (a container
 * or a machine beside this one), or one under an ending kept for private use.
 */
function onOwnNetwork(url: string): boolean {
  const host = hostOf(url);
  if (isIP(host)) return within(ownNetwork, host);
  return /^[^.]+$|\.(local|internal|home\.arpa)$/.test(host);
}

/** Where the Smithable model runs: as said, else by an address known to be in the EU. */
export function modelLocation(url: string, said: string | undefined): Location {
  if (said === "eu" || said === "elsewhere") return said;
  const known = URL.parse(url)?.protocol === "https:" && IN_THE_EU.includes(hostOf(url));
  return known ? "eu" : "unknown";
}

/** Where the local model runs: as said, else local on this machine or a private network. */
export function localLocation(url: string, said: string | undefined): Location {
  if (said === "local" || said === "eu" || said === "elsewhere") return said;
  return onThisMachine(url) || onOwnNetwork(url) ? "local" : "unknown";
}

/** The local model's place in words, for Smith's notice: its address when it is not the person's own. */
export function localPlace(url: string, location: Location): string {
  if (location !== "local") return `the model at ${hostOf(url) || "the address set for it"}`;
  return onThisMachine(url) ? "a model on this computer" : "a model on your own network";
}

const SETTINGS: Record<string, [model: string, setting: string, words: string]> = {
  local: [
    "local model",
    "SMITHABLE_LOCAL_LOCATION",
    "local (your own machine or network), eu or elsewhere",
  ],
  smithable: ["Smithable model", "SMITHABLE_MODEL_LOCATION", "eu (it runs in the EU) or elsewhere"],
};

/** What to set for a model kept out because nothing says where it runs. */
export function locationNeeded(name: string, env: NodeJS.ProcessEnv): string | undefined {
  const [model, setting, words] = SETTINGS[name] ?? [];
  if (!setting) return undefined;
  const said = env[setting]?.trim();
  const why = said ? `${setting} is "${said.slice(0, 40)}"` : `${setting} is not set`;
  return `The ${model} was left out because nothing says where it runs (${why}): set it to ${words}.`;
}
