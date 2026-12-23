/** Links come from the API, so only web addresses are followed: never "javascript:" or another scheme. */
export const webLink = (url: string | null | undefined) => (url && /^https?:\/\//i.test(url) ? url : undefined);
