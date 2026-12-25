import bcrypt from "bcryptjs";
import { BCRYPT_COST } from "../constants/auth.js";

export const hashPassword = (plain) => bcrypt.hash(plain, BCRYPT_COST);
export const verifyPassword = (plain, hash) => bcrypt.compare(plain, hash);

// Used when no user matches, so a missing account costs the same time as a wrong password.
export const DUMMY_HASH = "$2b$12$CwTycUXWue0Thq9StjUM0uJ8.ydJ6ZzvXl8eV6PU3ysZb2t4C4Ghe";
