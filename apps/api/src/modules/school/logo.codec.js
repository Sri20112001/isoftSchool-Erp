import { AppError } from "../../lib/errors.js";
import { ERROR_CODE } from "../../constants/platform.js";

export const LOGO_MAX_BYTES = 65536;

const SIGNATURES = {
  "image/png": (b) => b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  "image/jpeg": (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
};

/** Accepts only PNG or JPEG, checked by file signature, not by the claimed type. */
export function decodeLogo(contentType, dataBase64) {
  if (!SIGNATURES[contentType]) {
    throw new AppError(400, ERROR_CODE.BAD_REQUEST, "Logo must be a PNG or JPEG image");
  }
  if (typeof dataBase64 !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(dataBase64)) {
    throw new AppError(400, ERROR_CODE.BAD_REQUEST, "dataBase64 must be base64");
  }
  const bytes = Buffer.from(dataBase64, "base64");
  if (bytes.length === 0 || bytes.length > LOGO_MAX_BYTES) {
    throw new AppError(400, ERROR_CODE.BAD_REQUEST, `Logo must be between 1 byte and ${LOGO_MAX_BYTES / 1024} KB`);
  }
  if (!SIGNATURES[contentType](bytes)) {
    throw new AppError(400, ERROR_CODE.BAD_REQUEST, "The file is not a real PNG or JPEG");
  }
  return bytes;
}
