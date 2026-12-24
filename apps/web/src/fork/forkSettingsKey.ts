/**
 * Where fork settings are stored. On its own so the browser tests' setup can write them without
 * loading the app: a test file can no longer mock a module that setup already loaded.
 */
export const FORK_SETTINGS_STORAGE_KEY = "t3code:fork:settings:v1";
