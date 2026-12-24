// Ids are BigInt in the database and strings on the wire. Mappers call these
// explicitly; BigInt.prototype is never patched globally.
export const idToString = (value) => (value === null || value === undefined ? value : String(value));
