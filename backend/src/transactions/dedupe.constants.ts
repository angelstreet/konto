/** Rows created this close together come from the same sync run. */
export const SAME_RUN_WINDOW_MS = 5 * 60 * 1000;

/**
 * Hash prefixes whose ids can change when the same charge is sent again.
 * Other hashes (on-chain ids) are stable: identical rows are distinct charges.
 */
export const VOLATILE_HASH_PREFIXES = ['powens_', 'import_'];
