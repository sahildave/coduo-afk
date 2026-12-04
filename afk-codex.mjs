#!/usr/bin/env node
import { isMainModule } from "./scripts/lib.mjs";
import { main } from "./afk.mjs";

if (isMainModule(import.meta.url)) await main(process.argv.slice(2), { backend: "codex" });
