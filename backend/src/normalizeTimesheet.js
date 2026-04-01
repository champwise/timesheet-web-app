import { isDdMmYyDate, normalizeDateToDdMmYy } from "./dateUtils.js";

function compact(value) {
  return (value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

export function normalizeWorkHours(value) {
  const cleaned = compact(value);
  const match = cleaned.match(/\d+(?:\.\d+)?/);
  return match ? match[0] : "";
}

function dedupeEntries(entries = []) {
  const seen = new Set();
  return entries.filter((entry) => {
    const key =
      `${compact(entry.woNumber)}|${compact(entry.description)}|${compact(entry.workHours)}`.toLowerCase();
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

export function normalizeTimesheet(modelOutput = {}, rawText = "") {
  const warnings = [];

  const timesheetNo = compact(
    modelOutput.timesheetNo || modelOutput.timesheetNumber || modelOutput.no || modelOutput.number
  );
  const name = compact(modelOutput.name);
  const date = normalizeDateToDdMmYy(modelOutput.date);
  const shift = compact(modelOutput.shift).toUpperCase();
  const signature1 = compact(modelOutput.signature1 || modelOutput.employeeSignature);
  const signature2 = compact(modelOutput.signature2 || modelOutput.supervisorSignature);

  let entries = Array.isArray(modelOutput.entries)
    ? modelOutput.entries.map((entry) => ({
        woNumber: compact(entry?.woNumber),
        description: compact(entry?.description),
        workHours: normalizeWorkHours(entry?.workHours)
      }))
    : [];

  entries = dedupeEntries(entries).filter(
    (entry) => entry.woNumber || entry.description || entry.workHours
  );

  const missingEditableHeaderFields = [];
  if (!timesheetNo) missingEditableHeaderFields.push("Timesheet No");
  if (!name) missingEditableHeaderFields.push("Name");
  if (!date) missingEditableHeaderFields.push("Date");
  if (!shift) missingEditableHeaderFields.push("Shift");
  if (missingEditableHeaderFields.length > 0) {
    warnings.push(
      `Could not read handwritten header fields (${missingEditableHeaderFields.join(
        ", "
      )}) from this image. Please review and enter them manually.`
    );
  }
  if (compact(modelOutput.date) && !isDdMmYyDate(date)) {
    warnings.push("Date format not recognized. Please use DD/MM/YY (example: 18/03/26).");
  }
  if (entries.length === 0) {
    warnings.push("Work entries were not confidently extracted.");
  }

  return {
    timesheetNo,
    name,
    date,
    shift,
    signature1,
    signature2,
    entries,
    warnings,
    rawText: compact(rawText)
  };
}
