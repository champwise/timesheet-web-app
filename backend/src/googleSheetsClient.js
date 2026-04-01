import { isDdMmYyDate, normalizeDateToDdMmYy } from "./dateUtils.js";
import { google } from "googleapis";
import { Readable } from "stream";

const SPREADSHEET_MIME = "application/vnd.google-apps.spreadsheet";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const HEADER_ROW = [
  "name",
  "date",
  "shift",
  "timesheet no",
  "W/O number",
  "Description",
  "work hours"
];
const TOTAL_LABEL = "TOTAL";
const SUMMARY_SHEET_TITLE = "SUMMARY";
const SUMMARY_HEADER_ROW = ["employee", "total hours", "rate", "total charge ex gst"];
const SUMMARY_GRAND_TOTAL_LABEL = "GRAND TOTAL";
const DEFAULT_EMPLOYEE_RATE = 125;
const INVALID_SHEET_CHARS_REGEX = /[\[\]\:\*\?\/\\]/g;
const TRAINING_DATA_FOLDER_NAME = "training data";

function getConfig() {
  const oauthClientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const oauthClientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const oauthRefreshToken = process.env.GOOGLE_OAUTH_REFRESH_TOKEN;
  const driveFolderId = process.env.GOOGLE_DRIVE_FOLDER_ID;

  if (!oauthClientId || !oauthClientSecret || !oauthRefreshToken || !driveFolderId) {
    throw new Error(
      "Missing Google OAuth configuration. Required: GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_OAUTH_REFRESH_TOKEN, GOOGLE_DRIVE_FOLDER_ID."
    );
  }

  return {
    oauthClientId,
    oauthClientSecret,
    oauthRefreshToken,
    driveFolderId
  };
}

function parseDateParts(dateString) {
  const normalized = normalizeDateToDdMmYy(dateString);
  if (!normalized || !isDdMmYyDate(normalized)) {
    throw new Error("Date format not recognized. Please use DD/MM/YY (example: 18/03/26).");
  }
  const match = normalized.match(/^(\d{2})\/(\d{2})\/(\d{2})$/);
  if (!match) {
    throw new Error("Date format not recognized. Please use DD/MM/YY (example: 18/03/26).");
  }
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = 2000 + Number(match[3]);
  return { day, month, year };
}

function buildMonthlySpreadsheetTitle(dateString) {
  const { month, year } = parseDateParts(dateString);
  if (month < 1 || month > 12) {
    throw new Error(`Invalid month "${month}" in timesheet date.`);
  }

  const monthNames = [
    "JANUARY",
    "FEBRUARY",
    "MARCH",
    "APRIL",
    "MAY",
    "JUNE",
    "JULY",
    "AUGUST",
    "SEPTEMBER",
    "OCTOBER",
    "NOVEMBER",
    "DECEMBER"
  ];

  return `${monthNames[month - 1]} ${year} FGM TIMESHEETS`;
}

function buildMonthYearFolderTitle(dateString) {
  const { month, year } = parseDateParts(dateString);
  if (month < 1 || month > 12) {
    throw new Error(`Invalid month "${month}" in timesheet date.`);
  }

  const monthNames = [
    "JANUARY",
    "FEBRUARY",
    "MARCH",
    "APRIL",
    "MAY",
    "JUNE",
    "JULY",
    "AUGUST",
    "SEPTEMBER",
    "OCTOBER",
    "NOVEMBER",
    "DECEMBER"
  ];

  return `${monthNames[month - 1]} ${year}`;
}

function escapeDriveQueryValue(value) {
  return String(value || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function normalizeEmployeeTabBaseName(employeeName) {
  const input = String(employeeName || "").trim();
  if (!input) {
    return "Employee";
  }

  const words = input.split(/\s+/).filter(Boolean);
  let firstLast = words.slice(0, 2).join(" ").trim();
  if (!firstLast) {
    firstLast = input;
  }

  const cleaned = firstLast.replace(INVALID_SHEET_CHARS_REGEX, " ").replace(/\s+/g, " ").trim();
  const fallback = cleaned || "Employee";
  return fallback.slice(0, 100);
}

function normalizeForComparison(value) {
  return String(value || "").trim().toLowerCase();
}

async function createGoogleClients() {
  const { oauthClientId, oauthClientSecret, oauthRefreshToken } = getConfig();
  const auth = new google.auth.OAuth2(oauthClientId, oauthClientSecret);
  auth.setCredentials({ refresh_token: oauthRefreshToken });
  await auth.getAccessToken();

  return {
    sheets: google.sheets({ version: "v4", auth }),
    drive: google.drive({ version: "v3", auth })
  };
}

async function findSpreadsheetInFolder(driveClient, folderId, title) {
  const query = [
    `mimeType='${SPREADSHEET_MIME}'`,
    "trashed=false",
    `name='${escapeDriveQueryValue(title)}'`,
    `'${escapeDriveQueryValue(folderId)}' in parents`
  ].join(" and ");

  const response = await driveClient.files.list({
    q: query,
    pageSize: 1,
    orderBy: "modifiedTime desc",
    fields: "files(id,name,modifiedTime)",
    includeItemsFromAllDrives: true,
    supportsAllDrives: true
  });

  return response.data?.files?.[0] || null;
}

async function findFolderInFolder(driveClient, parentFolderId, folderName) {
  const query = [
    `mimeType='${FOLDER_MIME}'`,
    "trashed=false",
    `name='${escapeDriveQueryValue(folderName)}'`,
    `'${escapeDriveQueryValue(parentFolderId)}' in parents`
  ].join(" and ");

  const response = await driveClient.files.list({
    q: query,
    pageSize: 1,
    orderBy: "modifiedTime desc",
    fields: "files(id,name,modifiedTime)",
    includeItemsFromAllDrives: true,
    supportsAllDrives: true
  });

  return response.data?.files?.[0] || null;
}

async function createSpreadsheetInFolder(driveClient, folderId, title) {
  const response = await driveClient.files.create({
    requestBody: {
      name: title,
      mimeType: SPREADSHEET_MIME,
      parents: [folderId]
    },
    fields: "id,name",
    supportsAllDrives: true
  });

  if (!response.data?.id) {
    throw new Error("Failed to create monthly spreadsheet.");
  }

  return response.data;
}

async function createFolderInFolder(driveClient, parentFolderId, folderName) {
  const response = await driveClient.files.create({
    requestBody: {
      name: folderName,
      mimeType: FOLDER_MIME,
      parents: [parentFolderId]
    },
    fields: "id,name",
    supportsAllDrives: true
  });

  if (!response.data?.id) {
    throw new Error("Failed to create Drive folder for timesheet images.");
  }

  return response.data;
}

function sanitizeFilenamePart(value, fallbackValue) {
  const cleaned = String(value || "")
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/-+/g, "-")
    .trim()
    .replace(/^\.+|\.+$/g, "");
  return cleaned || fallbackValue;
}

function guessFileExtension(mimeType, originalName = "") {
  const normalizedMime = String(mimeType || "").toLowerCase().trim();
  const mimeExtensionMap = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/heic": ".heic",
    "image/heif": ".heif",
    "image/gif": ".gif",
    "image/bmp": ".bmp",
    "image/tiff": ".tiff"
  };

  if (mimeExtensionMap[normalizedMime]) {
    return mimeExtensionMap[normalizedMime];
  }

  const name = String(originalName || "").trim();
  const match = name.match(/(\.[A-Za-z0-9]{2,8})$/);
  if (match) {
    return match[1].toLowerCase();
  }
  return ".jpg";
}

function buildTimesheetImageFilename({ name, date, timesheetNo, mimeType, originalName }) {
  const safeName = sanitizeFilenamePart(name, "unknown-name");
  const safeDate = sanitizeFilenamePart(date, "unknown-date");
  const safeTimesheetNo = sanitizeFilenamePart(timesheetNo, "unknown-timesheet");
  const extension = guessFileExtension(mimeType, originalName);
  return `${safeName}-${safeDate}-${safeTimesheetNo}${extension}`;
}

async function ensureTimesheetImageFolder(driveClient, rootFolderId, dateString) {
  const folderTitle = buildMonthYearFolderTitle(dateString);
  const existing = await findFolderInFolder(driveClient, rootFolderId, folderTitle);
  if (existing) {
    return { folderId: existing.id, folderTitle: existing.name || folderTitle, created: false };
  }

  const created = await createFolderInFolder(driveClient, rootFolderId, folderTitle);
  return { folderId: created.id, folderTitle: created.name || folderTitle, created: true };
}

async function ensureNamedFolder(driveClient, rootFolderId, folderName) {
  const existing = await findFolderInFolder(driveClient, rootFolderId, folderName);
  if (existing) {
    return { folderId: existing.id, folderTitle: existing.name || folderName, created: false };
  }
  const created = await createFolderInFolder(driveClient, rootFolderId, folderName);
  return { folderId: created.id, folderTitle: created.name || folderName, created: true };
}

function createSampleId() {
  const now = new Date();
  const yyyy = String(now.getUTCFullYear());
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(now.getUTCDate()).padStart(2, "0");
  const hh = String(now.getUTCHours()).padStart(2, "0");
  const mi = String(now.getUTCMinutes()).padStart(2, "0");
  const ss = String(now.getUTCSeconds()).padStart(2, "0");
  const rand = Math.random().toString(36).slice(2, 8);
  return `ts_${yyyy}${mm}${dd}_${hh}${mi}${ss}_${rand}`;
}

async function getFirstSheetTitle(sheetsClient, spreadsheetId) {
  const metadata = await sheetsClient.spreadsheets.get({
    spreadsheetId,
    includeGridData: false
  });

  const firstSheetTitle = metadata.data?.sheets?.[0]?.properties?.title;
  if (!firstSheetTitle) {
    throw new Error("Could not resolve first tab title in target spreadsheet.");
  }
  return firstSheetTitle;
}

async function getSpreadsheetSheets(sheetsClient, spreadsheetId) {
  const metadata = await sheetsClient.spreadsheets.get({
    spreadsheetId,
    includeGridData: false
  });
  return metadata.data?.sheets || [];
}

function pickUniqueTabName(baseName, existingTitles) {
  const existing = new Set(existingTitles.map((title) => normalizeForComparison(title)));
  if (!existing.has(normalizeForComparison(baseName))) {
    return baseName;
  }

  for (let i = 2; i < 1000; i += 1) {
    const suffix = ` ${i}`;
    const candidate = `${baseName.slice(0, Math.max(1, 100 - suffix.length))}${suffix}`;
    if (!existing.has(normalizeForComparison(candidate))) {
      return candidate;
    }
  }
  throw new Error("Could not allocate unique employee tab name.");
}

async function ensureEmployeeTab(sheetsClient, spreadsheetId, employeeName) {
  const sheets = await getSpreadsheetSheets(sheetsClient, spreadsheetId);
  const existingTitles = sheets
    .map((sheet) => sheet.properties?.title)
    .filter(Boolean);

  const baseName = normalizeEmployeeTabBaseName(employeeName);
  const normalizedBase = normalizeForComparison(baseName);
  const existingMatch = existingTitles.find((title) => normalizeForComparison(title) === normalizedBase);
  if (existingMatch) {
    const sheet = sheets.find(
      (s) => normalizeForComparison(s.properties?.title) === normalizeForComparison(existingMatch)
    );
    return {
      sheetTitle: existingMatch,
      sheetId: Number.isFinite(sheet?.properties?.sheetId) ? sheet.properties.sheetId : 0
    };
  }

  const newTitle = pickUniqueTabName(baseName, existingTitles);
  const addResponse = await sheetsClient.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [{ addSheet: { properties: { title: newTitle } } }]
    }
  });

  const createdSheetId =
    addResponse.data?.replies?.[0]?.addSheet?.properties?.sheetId;

  return {
    sheetTitle: newTitle,
    sheetId: Number.isFinite(createdSheetId) ? createdSheetId : 0
  };
}

async function ensureSummaryTab(sheetsClient, spreadsheetId) {
  const sheets = await getSpreadsheetSheets(sheetsClient, spreadsheetId);
  const existingSummary = sheets.find(
    (sheet) =>
      normalizeForComparison(sheet.properties?.title) === normalizeForComparison(SUMMARY_SHEET_TITLE)
  );

  if (existingSummary?.properties?.title) {
    return {
      sheetTitle: existingSummary.properties.title,
      sheetId: Number.isFinite(existingSummary.properties.sheetId)
        ? existingSummary.properties.sheetId
        : 0
    };
  }

  const addResponse = await sheetsClient.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [{ addSheet: { properties: { title: SUMMARY_SHEET_TITLE } } }]
    }
  });
  const createdSheetId = addResponse.data?.replies?.[0]?.addSheet?.properties?.sheetId;

  return {
    sheetTitle: SUMMARY_SHEET_TITLE,
    sheetId: Number.isFinite(createdSheetId) ? createdSheetId : 0
  };
}

function normalizeHeaderCell(value) {
  return String(value || "").trim().toLowerCase();
}

async function ensureHeaderRow(sheetsClient, spreadsheetId, sheetTitle) {
  const headerRange = `${sheetTitle}!A1:G1`;
  const current = await sheetsClient.spreadsheets.values.get({
    spreadsheetId,
    range: headerRange
  });

  const existingHeader = current.data?.values?.[0] || [];
  const existingNormalized = existingHeader.map(normalizeHeaderCell);
  const expectedNormalized = HEADER_ROW.map(normalizeHeaderCell);

  const matches =
    existingNormalized.length === expectedNormalized.length &&
    existingNormalized.every((value, index) => value === expectedNormalized[index]);

  if (!matches) {
    await sheetsClient.spreadsheets.values.update({
      spreadsheetId,
      range: headerRange,
      valueInputOption: "RAW",
      requestBody: { values: [HEADER_ROW] }
    });
  }

  // Clear legacy signature columns if they exist from earlier schema versions.
  await sheetsClient.spreadsheets.values.clear({
    spreadsheetId,
    range: `${sheetTitle}!H:I`
  });
}

function parseNumericHours(value) {
  const parsed = Number(String(value || "").trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function formatHours(value) {
  if (!Number.isFinite(value)) {
    return "";
  }
  if (Number.isInteger(value)) {
    return String(value);
  }
  return String(Number(value.toFixed(2)));
}

function findExistingTotalRowIndex(rows) {
  for (let i = rows.length - 1; i >= 1; i -= 1) {
    const row = rows[i] || [];
    const description = String(row[5] || "").trim().toUpperCase();
    if (description === TOTAL_LABEL) {
      return i;
    }
  }
  return -1;
}

function buildTotalRow(totalHours) {
  return ["", "", "", "", "", TOTAL_LABEL, formatHours(totalHours)];
}

function isTotalRow(row) {
  const description = String(row?.[5] || "").trim().toUpperCase();
  return description === TOTAL_LABEL;
}

function sumEmployeeHoursFromRows(rows) {
  let totalHours = 0;
  let hasDataRows = false;

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i] || [];
    const isEmpty = row.every((cell) => String(cell || "").trim() === "");
    if (isEmpty || isTotalRow(row)) {
      continue;
    }
    hasDataRows = true;
    const value = parseNumericHours(row[6]);
    if (value != null) {
      totalHours += value;
    }
  }

  return { totalHours, hasDataRows };
}

async function computeWorkbookEmployeeTotals(sheetsClient, spreadsheetId, summarySheetTitle) {
  const sheets = await getSpreadsheetSheets(sheetsClient, spreadsheetId);
  const totals = [];

  for (const sheet of sheets) {
    const sheetTitle = sheet.properties?.title;
    if (!sheetTitle) {
      continue;
    }
    if (normalizeForComparison(sheetTitle) === normalizeForComparison(summarySheetTitle)) {
      continue;
    }

    const response = await sheetsClient.spreadsheets.values.get({
      spreadsheetId,
      range: `${sheetTitle}!A:G`
    });
    const rows = response.data?.values || [];
    const { totalHours, hasDataRows } = sumEmployeeHoursFromRows(rows);
    if (!hasDataRows) {
      continue;
    }

    totals.push({
      employee: sheetTitle,
      totalHours
    });
  }

  totals.sort((a, b) => a.employee.localeCompare(b.employee));
  return totals;
}

async function rewriteSummarySheet(sheetsClient, spreadsheetId) {
  const { sheetTitle, sheetId } = await ensureSummaryTab(sheetsClient, spreadsheetId);
  const employeeTotals = await computeWorkbookEmployeeTotals(sheetsClient, spreadsheetId, sheetTitle);
  const grandTotalHours = employeeTotals.reduce((sum, item) => sum + item.totalHours, 0);
  const grandTotalChargeExGst = employeeTotals.reduce(
    (sum, item) => sum + item.totalHours * DEFAULT_EMPLOYEE_RATE,
    0
  );
  const summaryValues = [
    SUMMARY_HEADER_ROW,
    ...employeeTotals.map((item) => [
      item.employee,
      formatHours(item.totalHours),
      DEFAULT_EMPLOYEE_RATE,
      formatHours(item.totalHours * DEFAULT_EMPLOYEE_RATE)
    ]),
    [SUMMARY_GRAND_TOTAL_LABEL, formatHours(grandTotalHours), "", formatHours(grandTotalChargeExGst)]
  ];

  await sheetsClient.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [
        {
          updateSheetProperties: {
            properties: {
              sheetId,
              index: 0
            },
            fields: "index"
          }
        }
      ]
    }
  });

  await sheetsClient.spreadsheets.values.clear({
    spreadsheetId,
    range: `${sheetTitle}!A:D`
  });
  await sheetsClient.spreadsheets.values.update({
    spreadsheetId,
    range: `${sheetTitle}!A1:D${summaryValues.length}`,
    valueInputOption: "RAW",
    requestBody: { values: summaryValues }
  });

  return sheetTitle;
}

async function deleteDefaultSheetIfEmpty(sheetsClient, spreadsheetId) {
  const sheets = await getSpreadsheetSheets(sheetsClient, spreadsheetId);
  const defaultSheet = sheets.find(
    (sheet) => normalizeForComparison(sheet.properties?.title) === normalizeForComparison("Sheet1")
  );
  if (!defaultSheet) {
    return false;
  }

  const sheetTitle = defaultSheet.properties?.title || "Sheet1";
  const sheetId = defaultSheet.properties?.sheetId;
  if (!Number.isFinite(sheetId)) {
    return false;
  }

  const valuesResponse = await sheetsClient.spreadsheets.values.get({
    spreadsheetId,
    range: `${sheetTitle}!A:Z`
  });
  const rows = valuesResponse.data?.values || [];
  const hasAnyValue = rows.some((row) =>
    (row || []).some((cell) => String(cell || "").trim() !== "")
  );

  if (hasAnyValue) {
    return false;
  }

  await sheetsClient.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [{ deleteSheet: { sheetId } }]
    }
  });
  return true;
}

function computeRunningTotal(rowsWithoutHeaderAndTotal, newRows) {
  const existingHours = rowsWithoutHeaderAndTotal.reduce((sum, row) => {
    const value = parseNumericHours(row[6]);
    return value == null ? sum : sum + value;
  }, 0);

  const incomingHours = newRows.reduce((sum, row) => {
    const value = parseNumericHours(row[6]);
    return value == null ? sum : sum + value;
  }, 0);

  return existingHours + incomingHours;
}

export async function uploadTimesheetImage({
  imageBuffer,
  mimeType,
  dateString,
  name,
  timesheetNo,
  originalName
}) {
  if (!imageBuffer) {
    throw new Error("Cannot upload timesheet image: missing image file buffer.");
  }

  const { driveFolderId } = getConfig();
  const { drive } = await createGoogleClients();
  const { folderId, folderTitle, created } = await ensureTimesheetImageFolder(
    drive,
    driveFolderId,
    dateString
  );

  const fileName = buildTimesheetImageFilename({
    name,
    date: dateString,
    timesheetNo,
    mimeType,
    originalName
  });

  const uploaded = await drive.files.create({
    requestBody: {
      name: fileName,
      parents: [folderId]
    },
    media: {
      mimeType: mimeType || "image/jpeg",
      body: Readable.from(imageBuffer)
    },
    fields: "id,name,webViewLink,webContentLink",
    supportsAllDrives: true
  });

  if (!uploaded.data?.id) {
    throw new Error("Failed to upload timesheet image to Google Drive.");
  }

  return {
    fileId: uploaded.data.id,
    fileName: uploaded.data.name || fileName,
    webViewLink: uploaded.data.webViewLink || "",
    webContentLink: uploaded.data.webContentLink || "",
    folderId,
    folderTitle,
    createdFolder: created
  };
}

export async function uploadTrainingDataPair({
  imageBuffer,
  mimeType,
  originalName,
  confirmedPayload
}) {
  if (!imageBuffer) {
    throw new Error("Cannot upload training data: missing image file buffer.");
  }

  const { driveFolderId } = getConfig();
  const { drive } = await createGoogleClients();
  const { folderId, folderTitle, created } = await ensureNamedFolder(
    drive,
    driveFolderId,
    TRAINING_DATA_FOLDER_NAME
  );

  const sampleId = createSampleId();
  const imageExtension = guessFileExtension(mimeType, originalName);
  const imageFileName = `${sampleId}${imageExtension}`;
  const jsonFileName = `${sampleId}.json`;
  const jsonPayload = {
    ...confirmedPayload,
    metadata: {
      sampleId,
      savedAt: new Date().toISOString(),
      sourceFileName: String(originalName || "").trim()
    }
  };

  const uploadedImage = await drive.files.create({
    requestBody: {
      name: imageFileName,
      parents: [folderId]
    },
    media: {
      mimeType: mimeType || "image/jpeg",
      body: Readable.from(imageBuffer)
    },
    fields: "id,name,webViewLink",
    supportsAllDrives: true
  });

  const uploadedJson = await drive.files.create({
    requestBody: {
      name: jsonFileName,
      parents: [folderId]
    },
    media: {
      mimeType: "application/json",
      body: Readable.from(Buffer.from(JSON.stringify(jsonPayload, null, 2), "utf8"))
    },
    fields: "id,name,webViewLink",
    supportsAllDrives: true
  });

  if (!uploadedImage.data?.id || !uploadedJson.data?.id) {
    throw new Error("Failed to upload training image+JSON pair to Google Drive.");
  }

  return {
    ok: true,
    sampleId,
    folderId,
    folderTitle,
    createdFolder: created,
    imageFileId: uploadedImage.data.id,
    imageFileName: uploadedImage.data.name || imageFileName,
    imageWebViewLink: uploadedImage.data.webViewLink || "",
    jsonFileId: uploadedJson.data.id,
    jsonFileName: uploadedJson.data.name || jsonFileName,
    jsonWebViewLink: uploadedJson.data.webViewLink || ""
  };
}

export async function appendRowsToMonthlySheet(rows, dateString, employeeName) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("No rows provided for Google Sheets append.");
  }

  const { driveFolderId } = getConfig();
  const targetTitle = buildMonthlySpreadsheetTitle(dateString);
  const { sheets, drive } = await createGoogleClients();

  const existing = await findSpreadsheetInFolder(drive, driveFolderId, targetTitle);
  const spreadsheet = existing || (await createSpreadsheetInFolder(drive, driveFolderId, targetTitle));
  const spreadsheetId = spreadsheet.id;
  const spreadsheetTitle = spreadsheet.name || targetTitle;
  const { sheetTitle, sheetId } = await ensureEmployeeTab(sheets, spreadsheetId, employeeName);
  await ensureHeaderRow(sheets, spreadsheetId, sheetTitle);
  const fullRange = `${sheetTitle}!A:G`;
  const existingDataResponse = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: fullRange
  });
  const allRows = existingDataResponse.data?.values || [];

  const totalRowIndex = findExistingTotalRowIndex(allRows);
  let updatedRange = "";

  if (totalRowIndex >= 0) {
    const totalRow1Based = totalRowIndex + 1;
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [
          {
            insertRange: {
              range: {
                sheetId,
                startRowIndex: totalRowIndex,
                endRowIndex: totalRowIndex + rows.length,
                startColumnIndex: 0,
                endColumnIndex: 7
              },
              shiftDimension: "ROWS"
            }
          }
        ]
      }
    });

    const insertStart = totalRow1Based;
    const insertEnd = totalRow1Based + rows.length - 1;
    const insertRange = `${sheetTitle}!A${insertStart}:G${insertEnd}`;
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: insertRange,
      valueInputOption: "RAW",
      requestBody: { values: rows }
    });

    const existingNonTotalRows = allRows
      .slice(1)
      .filter((row, idx) => idx + 1 !== totalRowIndex);
    const runningTotal = computeRunningTotal(existingNonTotalRows, rows);
    const totalRange = `${sheetTitle}!A${totalRow1Based + rows.length}:G${totalRow1Based + rows.length}`;
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: totalRange,
      valueInputOption: "RAW",
      requestBody: { values: [buildTotalRow(runningTotal)] }
    });

    updatedRange = `${sheetTitle}!A${insertStart}:G${totalRow1Based + rows.length}`;
  } else {
    const appendResponse = await sheets.spreadsheets.values.append({
      spreadsheetId,
      range: fullRange,
      valueInputOption: "RAW",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values: rows }
    });

    const existingRowsWithoutHeader = allRows.slice(1);
    const runningTotal = computeRunningTotal(existingRowsWithoutHeader, rows);
    await sheets.spreadsheets.values.append({
      spreadsheetId,
      range: fullRange,
      valueInputOption: "RAW",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values: [buildTotalRow(runningTotal)] }
    });

    updatedRange = appendResponse.data?.updates?.updatedRange || "";
  }

  const summarySheetTitle = await rewriteSummarySheet(sheets, spreadsheetId);
  await deleteDefaultSheetIfEmpty(sheets, spreadsheetId);

  return {
    spreadsheetId,
    spreadsheetTitle,
    sheetTitle,
    summarySheetTitle,
    updatedRange,
    appendedRows: rows.length,
    createdSpreadsheet: !existing
  };
}
