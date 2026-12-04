#!/usr/bin/env node
import { main } from "../src/cli.js";
import { installInterruptHandlers } from "../src/lib/interrupt.js";

installInterruptHandlers();

process.exitCode = await main(process.argv.slice(2));
