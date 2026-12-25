/**
 * The lines printed under a school's name on receipts and fee structures. Empty fields are left out.
 * Pure, so the printed layout can be tested without a database.
 */
export function schoolDetailLines(school) {
  const lines = [];
  if (school.address) lines.push(school.address);
  const contact = [school.phone ? `Phone ${school.phone}` : null, school.email].filter(Boolean).join("   ·   ");
  if (contact) lines.push(contact);
  if (school.registrationNo) lines.push(`Registration no. ${school.registrationNo}`);
  return lines;
}
