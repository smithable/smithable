import { spawnSync } from "node:child_process";

/** Whether the FFmpeg on the path writes WebP, as the picture copies need: some builds do not. */
export function writesWebp(path = process.env.PATH): boolean {
  const { status, stdout } = spawnSync("ffmpeg", ["-hide_banner", "-encoders"], {
    encoding: "utf8",
    env: { ...process.env, PATH: path },
  });
  return status === 0 && /^\s*V\S*\s+libwebp(?:\s|$)/m.test(stdout);
}
