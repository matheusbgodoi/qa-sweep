/** A wrong command line (unknown agent, bad flag value, missing argument); the CLI prints it and exits 2. */
export class UsageError extends Error {
  name = "UsageError";
}
