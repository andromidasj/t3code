/**
 * Where fork settings are stored. On its own so the browser tests' setup can write them without
 * loading the app: a test file can no longer mock a module that setup already loaded.
 */
export const FORK_SETTINGS_STORAGE_KEY = "t3code:fork:settings:v1";

/** Whether Needs you opens as Front desk (see frontDeskStore); here for the browser tests' setup too. */
export const FRONT_DESK_LANDING_KEY = "t3code:fork:r3:landing";
