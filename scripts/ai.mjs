#!/usr/bin/env node

import { sessionsMain } from "./ai-local/sessions-cli.mjs";

process.exitCode = (await sessionsMain(process.argv.slice(2))).exitCode;
