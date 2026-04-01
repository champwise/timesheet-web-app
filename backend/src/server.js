import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import multer from "multer";
import path from "path";
import { fileURLToPath } from "url";
import {
  appendRowsToMonthlySheet,
  uploadTimesheetImage,
  uploadTrainingDataPair
} from "./googleSheetsClient.js";
import { normalizeDateToDdMmYy } from "./dateUtils.js";
import { extractTimesheetWithOpenAI } from "./openaiClient.js";
import { normalizeTimesheet, normalizeWorkHours } from "./normalizeTimesheet.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendRoot = path.resolve(__dirname, "..");
const workspaceRoot = path.resolve(backendRoot, "..");

// Load env values from common local locations.
dotenv.config({ path: path.join(workspaceRoot, ".env.local") });
dotenv.config({ path: path.join(workspaceRoot, ".env") });
dotenv.config({ path: path.join(backendRoot, ".env") });

const app = express();
const port = Number(process.env.PORT) || 3001;
app.use(express.json({ limit: "1mb" }));

function isLocalDevOrigin(origin) {
  try {
    const parsed = new URL(origin);
    if (!/^https?:$/.test(parsed.protocol)) {
      return false;
    }

    const host = parsed.hostname;
    if (host === "localhost" || host === "127.0.0.1") {
      return true;
    }
    if (/^10\.\d+\.\d+\.\d+$/.test(host)) {
      return true;
    }
    if (/^192\.168\.\d+\.\d+$/.test(host)) {
      return true;
    }
    const match172 = host.match(/^172\.(\d+)\.\d+\.\d+$/);
    if (match172) {
      const secondOctet = Number(match172[1]);
      return secondOctet >= 16 && secondOctet <= 31;
    }
    return false;
  } catch (_error) {
    return false;
  }
}

app.use(
  cors({
    origin(origin, callback) {
      // Allow non-browser tools (curl/postman) and local dev UIs.
      if (!origin) {
        callback(null, true);
        return;
      }

      const configuredOrigins = String(process.env.CORS_ORIGIN || "")
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);

      if (configuredOrigins.includes(origin)) {
        callback(null, true);
        return;
      }

      if (isLocalDevOrigin(origin)) {
        callback(null, true);
        return;
      }

      callback(new Error("Not allowed by CORS"));
    }
  })
);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.post("/api/extract", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded. Use field name 'file'." });
    }

    const extraction = await extractTimesheetWithOpenAI(req.file);

    const normalized = normalizeTimesheet(extraction.parsed, extraction.rawText);

    if (normalized.entries.length === 0) {
      normalized.entries = [{ woNumber: "", description: "", workHours: "" }];
    }

    return res.json(normalized);
  } catch (error) {
    const upstreamError =
      error?.response?.data?.error?.message ||
      error?.response?.data?.msg ||
      error?.response?.data?.message ||
      error?.response?.data?.error;
    const message = upstreamError || error.message || "Unexpected extraction error.";
    return res.status(500).json({ error: message });
  }
});

function mapTimesheetToRows(payload) {
  const normalizedDate = normalizeSheetDate(payload.date);
  const normalizedShift = normalizeShiftCode(payload.shift);
  const cleanedEntries = getCleanedEntries(payload);

  const dataRows = cleanedEntries.map((entry) => [
    String(payload.name || "").trim(),
    normalizedDate,
    normalizedShift,
    String(payload.timesheetNo || "").trim(),
    entry.woNumber,
    entry.description,
    entry.workHours
  ]);

  return dataRows;
}

function getCleanedEntries(payload) {
  const entries = Array.isArray(payload.entries) ? payload.entries : [];
  return entries
    .map((entry) => ({
      woNumber: String(entry?.woNumber || "").trim(),
      description: String(entry?.description || "").trim(),
      workHours: normalizeWorkHours(entry?.workHours)
    }))
    .filter((entry) => entry.woNumber || entry.description || entry.workHours);
}

function normalizeSheetDate(value) {
  return normalizeDateToDdMmYy(value);
}

const SIX_DIGIT_REGEX = /^\d{6}$/;

function normalizeShiftCode(value) {
  const cleaned = String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "";
  if (
    cleaned === "D" ||
    cleaned === "D S" ||
    cleaned === "DS" ||
    cleaned === "DAY" ||
    cleaned === "DAY SHIFT" ||
    cleaned === "DAYSHIFT"
  ) {
    return "D/S";
  }
  if (
    cleaned === "N" ||
    cleaned === "N S" ||
    cleaned === "NS" ||
    cleaned === "NIGHT" ||
    cleaned === "NIGHT SHIFT" ||
    cleaned === "NIGHTSHIFT"
  ) {
    return "N/S";
  }
  return "";
}

app.post("/api/append-sheet", upload.single("file"), async (req, res) => {
  try {
    let payload = req.body || {};
    if (typeof req.body?.payload === "string") {
      try {
        payload = JSON.parse(req.body.payload);
      } catch (_error) {
        return res.status(400).json({ error: "Invalid payload JSON in save request." });
      }
    }
    const requiredFields = [
      ["timesheetNo", "Timesheet No"],
      ["name", "Name"],
      ["date", "Date"],
      ["shift", "Shift"]
    ];
    const missingFields = requiredFields
      .filter(([field]) => !String(payload[field] || "").trim())
      .map(([, label]) => label);
    if (missingFields.length > 0) {
      return res.status(400).json({
        error: `Missing required field(s): ${missingFields.join(", ")}.`
      });
    }

    const timesheetNo = String(payload.timesheetNo || "").trim();
    if (!SIX_DIGIT_REGEX.test(timesheetNo)) {
      return res.status(400).json({
        error: "Timesheet No must be exactly 6 digits."
      });
    }

    const normalizedShift = normalizeShiftCode(payload.shift);
    if (!normalizedShift) {
      return res.status(400).json({
        error: "Shift must be Day/Night (or D/S, N/S)."
      });
    }
    payload.shift = normalizedShift;

    const hasInvalidEntry = (Array.isArray(payload.entries) ? payload.entries : []).some((entry) => {
      const woNumber = String(entry?.woNumber || "").trim();
      const description = String(entry?.description || "").trim();
      const workHours = normalizeWorkHours(entry?.workHours);
      const hasAny = woNumber || description || workHours;
      const hasAll = woNumber && description && workHours;
      return hasAny && !hasAll;
    });
    if (hasInvalidEntry) {
      return res.status(400).json({
        error:
          "Each work entry must include W/O number, Description, and work hours before saving."
      });
    }

    const invalidWoEntry = (Array.isArray(payload.entries) ? payload.entries : []).find((entry) => {
      const woNumber = String(entry?.woNumber || "").trim();
      return woNumber && !SIX_DIGIT_REGEX.test(woNumber);
    });
    if (invalidWoEntry) {
      return res.status(400).json({
        error: "Each W/O number must be exactly 6 digits."
      });
    }

    const rows = mapTimesheetToRows(payload);

    if (rows.length === 0) {
      return res
        .status(400)
        .json({ error: "No non-empty work entries found. Add at least one entry before saving." });
    }

    const result = await appendRowsToMonthlySheet(rows, payload.date, payload.name);
    let uploadedImage = null;
    let trainingDataUpload = null;
    if (req.file) {
      uploadedImage = await uploadTimesheetImage({
        imageBuffer: req.file.buffer,
        mimeType: req.file.mimetype,
        originalName: req.file.originalname,
        dateString: normalizeSheetDate(payload.date),
        name: payload.name,
        timesheetNo: payload.timesheetNo
      });

      try {
        trainingDataUpload = await uploadTrainingDataPair({
          imageBuffer: req.file.buffer,
          mimeType: req.file.mimetype,
          originalName: req.file.originalname,
          confirmedPayload: {
            timesheetNo: String(payload.timesheetNo || "").trim(),
            name: String(payload.name || "").trim(),
            date: normalizeSheetDate(payload.date),
            shift: payload.shift,
            entries: getCleanedEntries(payload)
          }
        });
      } catch (trainingError) {
        trainingDataUpload = {
          ok: false,
          error: trainingError?.message || "Failed to upload training data pair."
        };
      }
    }

    return res.json({
      ok: true,
      appendedRows: result.appendedRows,
      spreadsheetTitle: result.spreadsheetTitle,
      spreadsheetId: result.spreadsheetId,
      createdSpreadsheet: result.createdSpreadsheet,
      sheetTitle: result.sheetTitle,
      summarySheetTitle: result.summarySheetTitle,
      uploadedImage,
      trainingDataUpload,
      updatedRange: result.updatedRange
    });
  } catch (error) {
    const upstreamError =
      error?.response?.data?.error?.message ||
      error?.response?.data?.error ||
      error?.message;
    return res.status(500).json({ error: upstreamError || "Failed to append to Google Sheet." });
  }
});

app.use((error, _req, res, _next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({
        error:
          "Image is too large. Please use a smaller/compressed photo (max 10MB) and try again."
      });
    }
    return res.status(400).json({ error: error.message || "File upload failed." });
  }

  if (error) {
    return res.status(500).json({ error: error.message || "Unexpected server error." });
  }

  return res.status(500).json({ error: "Unexpected server error." });
});

app.listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(`Backend listening on http://localhost:${port}`);
});
