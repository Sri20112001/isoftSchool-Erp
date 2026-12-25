import { withTenant } from "../../db/with-tenant.js";
import { writeAudit } from "../audit/audit.service.js";
import { translateDbError } from "../../lib/db-errors.js";
import { notFound, requirePublicId } from "../../lib/public-id.js";
import { dateOnly, toDateColumn } from "../../lib/validate.js";

const presentYear = (y) => ({
  id: y.publicId,
  code: y.code,
  startsOn: dateOnly(y.startsOn),
  endsOn: dateOnly(y.endsOn),
  isCurrent: y.isCurrent,
});
const presentClass = (c) => ({
  id: c.publicId,
  name: c.name,
  ordinal: c.ordinal,
  sections: (c.sections ?? []).map((s) => ({ id: s.publicId, name: s.name })),
});
const presentSubject = (s) => ({ id: s.publicId, code: s.code, name: s.name });

export async function listAcademicYears(tenantId) {
  return withTenant(tenantId, async (tx) => {
    const rows = await tx.academicYear.findMany({ orderBy: { startsOn: "desc" } });
    return rows.map(presentYear);
  });
}

export async function createAcademicYear(tenantId, actorUserId, input) {
  return withTenant(tenantId, async (tx) => {
    // Only one current year per school: clear the flag before setting it again.
    if (input.isCurrent) {
      await tx.academicYear.updateMany({ where: { isCurrent: true }, data: { isCurrent: false } });
    }
    let year;
    try {
      year = await tx.academicYear.create({
        data: {
          tenantId: BigInt(tenantId),
          code: input.code,
          startsOn: toDateColumn(input.startsOn),
          endsOn: toDateColumn(input.endsOn),
          isCurrent: input.isCurrent,
        },
      });
    } catch (err) {
      translateDbError(err, { conflict: "That academic year already exists" });
    }
    await writeAudit(tx, {
      tenantId, actorUserId, action: "academic_year.create", entity: "academic_year", entityId: year.id,
      detail: { code: year.code },
    });
    return presentYear(year);
  });
}

export async function makeCurrentAcademicYear(tenantId, actorUserId, publicId) {
  const id = requirePublicId(publicId, "Academic year");
  return withTenant(tenantId, async (tx) => {
    const year = await tx.academicYear.findUnique({ where: { publicId: id } });
    if (!year) throw notFound("Academic year");
    await tx.academicYear.updateMany({ where: { isCurrent: true }, data: { isCurrent: false } });
    const updated = await tx.academicYear.update({ where: { id: year.id }, data: { isCurrent: true } });
    await writeAudit(tx, {
      tenantId, actorUserId, action: "academic_year.make_current", entity: "academic_year", entityId: year.id,
      detail: { code: year.code },
    });
    return presentYear(updated);
  });
}

export async function listClasses(tenantId) {
  return withTenant(tenantId, async (tx) => {
    const rows = await tx.schoolClass.findMany({
      orderBy: { ordinal: "asc" },
      include: { sections: { orderBy: { name: "asc" } } },
    });
    return rows.map(presentClass);
  });
}

export async function createClass(tenantId, actorUserId, input) {
  return withTenant(tenantId, async (tx) => {
    let cls;
    try {
      cls = await tx.schoolClass.create({
        data: { tenantId: BigInt(tenantId), name: input.name, ordinal: input.ordinal },
      });
    } catch (err) {
      translateDbError(err, { conflict: "A class with that name already exists" });
    }
    await writeAudit(tx, {
      tenantId, actorUserId, action: "class.create", entity: "class", entityId: cls.id, detail: { name: cls.name },
    });
    return presentClass({ ...cls, sections: [] });
  });
}

export async function createSection(tenantId, actorUserId, classPublicId, input) {
  const id = requirePublicId(classPublicId, "Class");
  return withTenant(tenantId, async (tx) => {
    const cls = await tx.schoolClass.findUnique({ where: { publicId: id } });
    if (!cls) throw notFound("Class");
    let section;
    try {
      section = await tx.section.create({
        data: { tenantId: BigInt(tenantId), classId: cls.id, name: input.name },
      });
    } catch (err) {
      translateDbError(err, { conflict: "That section already exists in this class" });
    }
    await writeAudit(tx, {
      tenantId, actorUserId, action: "section.create", entity: "section", entityId: section.id,
      detail: { class: cls.name, name: section.name },
    });
    return { id: section.publicId, name: section.name, classId: cls.publicId };
  });
}

export async function listSubjects(tenantId) {
  return withTenant(tenantId, async (tx) => {
    const rows = await tx.subject.findMany({ orderBy: { code: "asc" } });
    return rows.map(presentSubject);
  });
}

export async function createSubject(tenantId, actorUserId, input) {
  return withTenant(tenantId, async (tx) => {
    let subject;
    try {
      subject = await tx.subject.create({
        data: { tenantId: BigInt(tenantId), code: input.code, name: input.name },
      });
    } catch (err) {
      translateDbError(err, { conflict: "A subject with that code already exists" });
    }
    await writeAudit(tx, {
      tenantId, actorUserId, action: "subject.create", entity: "subject", entityId: subject.id,
      detail: { code: subject.code },
    });
    return presentSubject(subject);
  });
}
