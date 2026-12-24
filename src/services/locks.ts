/**
 * Numbers of the PostgreSQL locks that let only one transaction at a time do something.
 * Whoever needs several takes them in this order: check, settings, history.
 */
export const HISTORY_LOCK = 4_207_001;
export const CHECK_LOCK = 4_207_002;
export const SETTINGS_LOCK = 4_207_003;
