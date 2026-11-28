import { checkSpecText } from "../spec-text-code-cases.js";
import { specTextShards } from "./shards.js";

for (const example of specTextShards["4"]) checkSpecText(example);
