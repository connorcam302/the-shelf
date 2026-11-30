/** The month the preview runs: the server's current month (UTC), e.g. "November". */
export const previewMonth = new Date().toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
