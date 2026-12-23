/** A ZIP, or something with a house number and a street, e.g. "500 Congress Ave Austin". */
export function looksLikeAddress(term: string) {
  return /^\d{5}(-\d{4})?$/.test(term) || (term.length >= 8 && /\d/.test(term) && /\s/.test(term));
}

/** Also the start of one still being typed, "500 Con". No candidate's name starts with a number. */
export const mayBeAddress = (term: string) => /^\d/.test(term) || looksLikeAddress(term);
