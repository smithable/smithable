/**
 * Where an app's dev server listens when nobody chose a host. It is given, not left to Vite: where
 * the machine's only IPv6 address is its loopback (a Docker container), Vite takes `localhost` as
 * ::1 and Node's fetch takes it as 127.0.0.1, so a server that is ready never answers. The app's
 * address stays http://localhost, which its sign-in and its cookies are bound to.
 */
export const DEV_HOST = "127.0.0.1";

/** Vite's arguments for an app's dev server: on this port or none, and on the host when one was chosen. */
export const devServerArgs = (
  port: number,
  { host = DEV_HOST, config }: { host?: string | undefined; config?: string } = {},
): string[] => [
  "dev",
  ...(config ? ["--config", config] : []),
  "--port",
  String(port),
  "--strictPort",
  "--host",
  host,
];

/**
 * What the dev server says, with its address as the app's own: Vite names the host it was given
 * ("Local: http://127.0.0.1:3000/"), and a person who opened that would not be on the address their
 * sign-in belongs to.
 */
export const withAppAddress = (said: string): string =>
  said.replace(/(Local.*\/\/)127\.0\.0\.1(?=:)/g, "$1localhost");

/** Whether a dev server that chose its own address answers on this machine, on either loopback. */
export async function answersLocally(port: number, path: string): Promise<boolean> {
  const asked = [DEV_HOST, "[::1]"].map((host) =>
    fetch(`http://${host}:${port}${path}`, { signal: AbortSignal.timeout(5000) }).then(
      (answer) => answer.ok,
      () => false,
    ),
  );
  return (await Promise.all(asked)).includes(true);
}
