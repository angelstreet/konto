/** A longer pause between two inserts of an account means another pass. */
export const PASS_GAP_MS = 3 * 1000;

/** Rows that must repeat in the same order to be read as a replayed list. */
export const MIN_REPLAY_ROWS = 3;

/**
 * Hash prefixes whose ids can change when the same charge is sent again.
 * Other hashes (on-chain ids) are stable: identical rows are distinct charges.
 */
export const VOLATILE_HASH_PREFIXES = ['powens_', 'import_'];
