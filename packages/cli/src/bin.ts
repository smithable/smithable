#!/usr/bin/env node
import { run } from "./cli.js";
import { checkKeptAfterChanges } from "./kept-run.js";

checkKeptAfterChanges();
process.exitCode = await run(process.argv.slice(2));
