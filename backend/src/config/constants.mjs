// A session token lasts this long. Activity in the app renews it, so this is
// also how long an idle session survives.
export const SESSION_IDLE_SECONDS = 60 * 60;

// However active the user is, a session ends this long after sign-in.
export const SESSION_MAX_SECONDS = 12 * 60 * 60;
