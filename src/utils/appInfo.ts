/** What Settings > About shows: which version this is, when it was built, and where its source and release notes live. */

export const REPO_URL = 'https://github.com/Chelyocarpus/Macrohard-Done';
export const CHANGELOG_URL = `${REPO_URL}/blob/main/CHANGELOG.md`;

/** The version from package.json, like "0.2.8" */
export const APP_VERSION: string = __APP_VERSION__;

/** When this build was made. In `npm run dev` it is when the dev server started. */
export const BUILD_DATE = new Date(__BUILD_TIME__);
