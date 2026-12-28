import { main } from "./worker.js";

/**
 * The process wrapper. Kept apart from the worker itself so tests can run a
 * job in-process without a module that exits the test runner.
 */
process.exitCode = await main();
