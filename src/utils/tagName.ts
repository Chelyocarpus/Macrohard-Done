/** A tag's name the way two names are compared: upper and lower case and extra spaces make no difference. No two tags may have the same one. */
export const normalizeCategoryName = (name: string): string => {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
};
