// Money is handled as whole paise (BigInt) in JavaScript. Floats never touch an amount.
const MONEY = /^\d{1,13}(\.\d{1,2})?$/;

/** "1500", "1500.5", "1500.50" -> 150050n paise. Returns null for anything else. */
export function parseMoney(value) {
  if (typeof value !== "string" || !MONEY.test(value)) return null;
  const [whole, frac = ""] = value.split(".");
  return BigInt(whole) * 100n + BigInt(frac.padEnd(2, "0"));
}

/** 150050n -> "1500.50". Negative values are formatted with a leading minus. */
export function formatMoney(paise) {
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  const s = `${abs / 100n}.${String(abs % 100n).padStart(2, "0")}`;
  return negative ? `-${s}` : s;
}

/** A Prisma Decimal (or number) from the database -> paise. Exact, because it goes through two decimal places. */
export function moneyFromDb(value) {
  const text = typeof value?.toFixed === "function" ? value.toFixed(2) : String(value);
  const paise = parseMoney(text.replace(/^-/, ""));
  if (paise === null) throw new Error(`unexpected money value from database: ${text}`);
  return text.startsWith("-") ? -paise : paise;
}

/** Like parseMoney, but a leading minus is allowed (for adjustments). "0" is returned as 0n. */
export function parseSignedMoney(value) {
  if (typeof value !== "string") return null;
  const negative = value.startsWith("-");
  const paise = parseMoney(negative ? value.slice(1) : value);
  if (paise === null) return null;
  return negative ? -paise : paise;
}
