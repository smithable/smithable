import { createHash } from "node:crypto";

export function kitFingerprint(templates) {
  return createHash("sha256")
    .update(JSON.stringify(Object.entries(templates).sort()))
    .digest("hex");
}
