import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";

const listener = createServer();
await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
const port = listener.address().port;
await new Promise((resolve) => listener.close(resolve));
const server = spawn(process.execPath, ["server.mjs"], {
  env: {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    PORT: String(port),
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    BETTER_AUTH_URL: `http://localhost:${port}`,
  },
  stdio: "inherit",
});
try {
  let response;
  for (let i = 0; i < 60; i++) {
    try {
      response = await fetch(`http://localhost:${port}/`);
      break;
    } catch {
      if (server.exitCode !== null) throw new Error(`server exited ${server.exitCode}`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  if (!response) throw new Error("server did not start");
  const body = await response.text();
  if (!response.ok || !body.includes("Paper moon"))
    throw new Error(
      `page returned ${response.status}; record present: ${body.includes("Paper moon")}`,
    );
} finally {
  if (server.exitCode === null) {
    server.kill();
    await new Promise((resolve) => server.once("exit", resolve));
  }
}
