/**
 * Test helpers ("Fill code (test site)") read codes from the API's developer
 * email log, which only exists on a developer's machine. They are shown in
 * `vite dev` only and left out of every build.
 */
export const DEV_TOOLS = import.meta.env.DEV;
