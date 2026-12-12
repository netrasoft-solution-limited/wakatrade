/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "true" on the hosted test site: show the dev test helpers (see src/lib/devTools.ts). */
  readonly VITE_DEV_TOOLS?: string;
}
