// Test-only source replacement. An impossible Snowflake executable is also
// configured by the harness, so a failed fixture cannot reach a live source.
export async function load(url, context, nextLoad) {
  if (url.endsWith("/mcp/book-of-business-read-session.mjs")) {
    const fixture = new URL("./preinstall-synthetic-book-session.mjs", import.meta.url).href;
    return {
      format: "module", shortCircuit: true,
      source: `export { BookOfBusinessReadSession, BOOK_OF_BUSINESS_READ_TIMEOUT_MS, BOOK_OF_BUSINESS_RETRY_TIMEOUT_MS, runBookOfBusinessStatement } from ${JSON.stringify(fixture)};`,
    };
  }
  if (url.endsWith("/mcp/persistent-snowflake-session.mjs")) {
    const fixture = new URL("./preinstall-synthetic-outreach-session.mjs", import.meta.url).href;
    return { format: "module", shortCircuit: true, source: `export { PersistentSnowflakeSession } from ${JSON.stringify(fixture)};` };
  }
  if (process.env.CSM_SYNTHETIC_SNOWFLAKE_STARTUP) {
    const original = JSON.stringify(url + "?invented-base");
    if (url.endsWith("/mcp/snowflake-onboarding.mjs")) return {
      format: "module", shortCircuit: true,
      source: `export * from ${original};
        export function inspectSnowflakeSetup() {
          if (process.env.CSM_SYNTHETIC_SNOWFLAKE_STARTUP === "missing_profile") return {
            state: "connection_missing",
            prerequisites: { cli: "available", connection: "missing" },
            next_action: { code: "CONFIGURE_SNOWFLAKE_ZDP", title: "Configure the connection" },
          };
          return { state: "configured", prerequisites: { cli: "available", connection: "present" } };
        }`,
    };
    if (url.endsWith("/mcp/snowflake-runtime.mjs")) return {
      format: "module", shortCircuit: true,
      source: `export * from ${original};
        export function resolveSnowflakeCommand() { return "/invented/runtime/snow"; }`,
    };
    if (url.endsWith("/mcp/credential-bridges.mjs")) return {
      format: "module", shortCircuit: true,
      source: `import { appendFileSync } from "node:fs";
        import { probeSnowflakeZdp as probe } from ${original};
        export * from ${original};
        export function probeSnowflakeZdp(options) {
          return probe({
            ...options,
            configFactory: () => ({ configPath: "/invented/config.toml", env: {}, cleanup() {} }),
            runner(command, args) {
              if (command !== "/invented/runtime/snow") throw new Error("Use the detected CLI.");
              const trace = process.env.CSM_SYNTHETIC_SNOWFLAKE_TRACE;
              if (args[2] === "connection" && args[3] === "test") {
                appendFileSync(trace, "connection test\\n");
                return { status: 0 };
              }
              if (args[2] !== "sql" || !args[6]?.includes("CURRENT_ROLE()")) throw new Error("Unexpected startup query.");
              appendFileSync(trace, "identity probe\\n");
              const role = process.env.CSM_SYNTHETIC_SNOWFLAKE_STARTUP === "wrong_role"
                ? "INVENTED_ROLE_WITHOUT_APPROVAL" : options.approvedReadOnlyRoles[0];
              return { status: 0, stdout: JSON.stringify([{
                CURRENT_USER: "invented-tester", CURRENT_ROLE: role, CURRENT_WAREHOUSE: "INVENTED_WAREHOUSE",
              }]) };
            },
          });
        }`,
    };
  }
  return nextLoad(url, context);
}
