const MONTH_LOOKUP = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12
};

function toTwoDigits(value) {
  return String(value).padStart(2, "0");
}

function toTwoDigitYear(year) {
  const normalized = Number(year);
  if (!Number.isFinite(normalized)) {
    return "";
  }
  return toTwoDigits(((normalized % 100) + 100) % 100);
}

function isValidDateParts(day, month) {
  return Number.isInteger(day) && Number.isInteger(month) && day >= 1 && day <= 31 && month >= 1 && month <= 12;
}

function formatDdMmYy(day, month, year) {
  if (!isValidDateParts(day, month)) {
    return "";
  }
  return `${toTwoDigits(day)}/${toTwoDigits(month)}/${toTwoDigitYear(year)}`;
}

function parseYear(token) {
  const year = Number(token);
  if (!Number.isFinite(year)) {
    return null;
  }
  if (token.length === 2) {
    return year < 70 ? 2000 + year : 1900 + year;
  }
  return year;
}

const LEADING_WEEKDAY_REGEX =
  /^(mon|monday|tue|tues|tuesday|wed|weds|wednesday|thu|thur|thurs|thursday|fri|friday|sat|saturday|sun|sunday)\b[,\.\- ]*/i;

function preprocessDateInput(input) {
  return String(input || "")
    .trim()
    .replace(/,/g, " ")
    .replace(/\s+/g, " ")
    .replace(LEADING_WEEKDAY_REGEX, "")
    .trim();
}

export function isDdMmYyDate(value) {
  const match = String(value || "").trim().match(/^(\d{2})\/(\d{2})\/(\d{2})$/);
  if (!match) {
    return false;
  }
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  return Number.isInteger(year) && isValidDateParts(day, month);
}

export function normalizeDateToDdMmYy(value) {
  const input = String(value || "").trim();
  if (!input) {
    return "";
  }

  const cleaned = preprocessDateInput(input);

  let match = cleaned.match(/^(\d{4})[.\/-](\d{1,2})[.\/-](\d{1,2})$/);
  if (match) {
    const year = parseYear(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const formatted = formatDdMmYy(day, month, year);
    if (formatted) return formatted;
  }

  match = cleaned.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})$/);
  if (match) {
    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = parseYear(match[3]);
    const formatted = formatDdMmYy(day, month, year);
    if (formatted) return formatted;
  }

  match = cleaned.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{2,4})$/);
  if (match) {
    const day = Number(match[1]);
    const month = MONTH_LOOKUP[String(match[2]).toLowerCase()];
    const year = parseYear(match[3]);
    const formatted = formatDdMmYy(day, month, year);
    if (formatted) return formatted;
  }

  match = cleaned.match(/^([A-Za-z]+)\s+(\d{1,2})\s+(\d{2,4})$/);
  if (match) {
    const month = MONTH_LOOKUP[String(match[1]).toLowerCase()];
    const day = Number(match[2]);
    const year = parseYear(match[3]);
    const formatted = formatDdMmYy(day, month, year);
    if (formatted) return formatted;
  }

  return cleaned;
}
