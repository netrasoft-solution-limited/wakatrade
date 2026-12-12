/**
 * Test helpers (WhatsApp simulator, "fill code", sample staff logins) are shown in
 * development, and on a hosted test site built with VITE_DEV_TOOLS=true. They
 * only work against an API whose NODE_ENV isn't production. A production build
 * without the flag leaves them out entirely.
 */
export const DEV_TOOLS = import.meta.env.DEV || import.meta.env.VITE_DEV_TOOLS === 'true';
