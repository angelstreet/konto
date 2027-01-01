/**
 * Stretches Clerk's own avatar trigger over the whole account row (via ::after),
 * so a click anywhere on the row toggles the user menu natively.
 * Clerk's wrappers must stay static so the overlay is sized by the row.
 */
export const ACCOUNT_BUTTON_APPEARANCE = {
  elements: {
    rootBox: '!static',
    userButtonBox: '!static',
    userButtonTrigger: "!static after:absolute after:inset-0 after:rounded-xl after:content-['']",
    avatarBox: 'w-7 h-7',
  },
};

/**
 * Clerk's own "delete account" removes only the login and would leave every
 * row in Konto behind. Settings has the one that erases everything.
 */
export const ACCOUNT_PROFILE_PROPS = {
  appearance: { elements: { profileSection__danger: { display: 'none' } } },
};
