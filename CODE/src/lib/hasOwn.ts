/**
 * Whether `key` is one of the object's own entries. Text from an address must be checked this way before it picks an
 * entry: "constructor" in {} is true, because every object inherits it.
 */
export const hasOwn = <T extends object>(object: T, key: PropertyKey): key is keyof T => Object.prototype.hasOwnProperty.call(object, key);
