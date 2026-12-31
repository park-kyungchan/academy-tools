function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Removes teacher-only `studentMemo` from a `dailyrecord get` or `brief` `data` object
 * without mutating the input. Returns `{ value, changed }`.
 */
export function stripStudentMemoFromData(data: unknown): { value: unknown; changed: boolean } {
  if (!isPlainObject(data)) return { value: data, changed: false };
  let changed = false;
  let next: Record<string, unknown> = data;
  if (Object.hasOwn(data, "studentMemo")) {
    next = { ...next };
    delete next["studentMemo"];
    changed = true;
  }
  const dailyRecord = next["dailyRecord"];
  if (isPlainObject(dailyRecord) && Object.hasOwn(dailyRecord, "studentMemo")) {
    if (!changed) next = { ...next };
    const dr = { ...dailyRecord };
    delete dr["studentMemo"];
    next["dailyRecord"] = dr;
    changed = true;
  }
  return { value: next, changed };
}

/**
 * Removes teacher-only `studentMemo` from a parsed `edu-ops` answer (`data.studentMemo`
 * and `data.dailyRecord.studentMemo`) without mutating the input.
 */
export function stripStudentMemoFromAnswer(parsed: unknown): { value: unknown; changed: boolean } {
  if (!isPlainObject(parsed) || !isPlainObject(parsed["data"])) return { value: parsed, changed: false };
  const inner = stripStudentMemoFromData(parsed["data"]);
  if (!inner.changed) return { value: parsed, changed: false };
  return { value: { ...parsed, data: inner.value }, changed: true };
}
