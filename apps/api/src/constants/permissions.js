// Permission codes and the role matrix. Deny by default: a role or permission
// not listed here grants nothing. There is no admin bypass.
export const PERMISSION = Object.freeze({
  SCHOOL_READ: "school.read",
  SCHOOL_SETTINGS: "school.settings",
  MEMBERS_MANAGE: "members.manage",
  STUDENTS_READ: "students.read",
  STUDENTS_WRITE: "students.write",
  FEES_READ: "fees.read",
  FEES_COLLECT: "fees.collect",
  FEES_MANAGE: "fees.manage",
  ADMISSIONS_READ: "admissions.read",
  ADMISSIONS_MANAGE: "admissions.manage",
  ACADEMICS_READ: "academics.read",
  ACADEMICS_MANAGE: "academics.manage",
  AUDIT_READ: "audit.read",
});

export const ROLE = Object.freeze({
  ADMIN: "admin",
  ACCOUNTS: "accounts",
  ADMISSIONS: "admissions",
  TEACHER: "teacher",
  VIEWER: "viewer",
});

export const ROLE_PERMISSIONS = Object.freeze({
  [ROLE.ADMIN]: Object.freeze(Object.values(PERMISSION)),
  [ROLE.ACCOUNTS]: Object.freeze([
    PERMISSION.SCHOOL_READ,
    PERMISSION.STUDENTS_READ,
    PERMISSION.FEES_READ,
    PERMISSION.FEES_COLLECT,
  ]),
  [ROLE.ADMISSIONS]: Object.freeze([
    PERMISSION.SCHOOL_READ,
    PERMISSION.STUDENTS_READ,
    PERMISSION.STUDENTS_WRITE,
    PERMISSION.ACADEMICS_READ,
    PERMISSION.ADMISSIONS_READ,
    PERMISSION.ADMISSIONS_MANAGE,
  ]),
  [ROLE.TEACHER]: Object.freeze([
    PERMISSION.SCHOOL_READ,
    PERMISSION.STUDENTS_READ,
    PERMISSION.ACADEMICS_READ,
  ]),
  [ROLE.VIEWER]: Object.freeze([
    PERMISSION.SCHOOL_READ,
    PERMISSION.STUDENTS_READ,
    PERMISSION.ACADEMICS_READ,
    PERMISSION.FEES_READ,
    PERMISSION.ADMISSIONS_READ,
  ]),
});
