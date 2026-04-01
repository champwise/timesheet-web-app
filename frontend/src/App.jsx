import { useEffect, useRef, useState } from "react";
import { appendTimesheetToSheet, extractTimesheet } from "./api";

const emptyEntry = () => ({
  woNumber: "",
  description: "",
  workHours: ""
});

const emptyData = {
  timesheetNo: "",
  name: "",
  date: "",
  shift: "",
  signature1: "",
  signature2: "",
  entries: [emptyEntry()]
};

const SIX_DIGIT_REGEX = /^\d{6}$/;
const NUMERIC_WORK_HOURS_REGEX = /^\d+(\.\d+)?$/;
const DDMMYY_REGEX = /^(\d{2})\/(\d{2})\/(\d{2})$/;

function normalizeShiftCode(value) {
  const cleaned = String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, " ");
  const compact = cleaned.replace(/\s+/g, " ").trim();
  if (!compact) {
    return "";
  }

  if (
    compact === "D" ||
    compact === "D S" ||
    compact === "DS" ||
    compact === "DAY" ||
    compact === "DAY SHIFT" ||
    compact === "DAYSHIFT"
  ) {
    return "D/S";
  }
  if (
    compact === "N" ||
    compact === "N S" ||
    compact === "NS" ||
    compact === "NIGHT" ||
    compact === "NIGHT SHIFT" ||
    compact === "NIGHTSHIFT"
  ) {
    return "N/S";
  }

  return "";
}

function isValidDdMmYyDate(value) {
  const match = String(value || "").trim().match(DDMMYY_REGEX);
  if (!match) {
    return false;
  }
  const day = Number(match[1]);
  const month = Number(match[2]);
  return day >= 1 && day <= 31 && month >= 1 && month <= 12;
}

function validateTimesheetData(data) {
  const missing = [];
  if (!String(data.timesheetNo || "").trim()) missing.push("Timesheet No");
  if (!String(data.name || "").trim()) missing.push("Name");
  if (!String(data.date || "").trim()) missing.push("Date");
  if (!String(data.shift || "").trim()) missing.push("Shift");

  if (missing.length > 0) {
    return {
      message: `Please complete required field(s): ${missing.join(", ")}.`,
      invalidWorkHoursRows: [],
      invalidDate: false
    };
  }

  if (!isValidDdMmYyDate(data.date)) {
    return {
      message: "Date must be in DD/MM/YY format (example: 18/03/26).",
      invalidWorkHoursRows: [],
      invalidDate: true
    };
  }

  if (!SIX_DIGIT_REGEX.test(String(data.timesheetNo || "").trim())) {
    return { message: "Timesheet No must be exactly 6 digits.", invalidWorkHoursRows: [], invalidDate: false };
  }

  const normalizedShift = normalizeShiftCode(data.shift);
  if (!normalizedShift) {
    return { message: "Shift must be Day/Night (or D/S, N/S).", invalidWorkHoursRows: [], invalidDate: false };
  }

  const entries = Array.isArray(data.entries) ? data.entries : [];
  const hasAtLeastOneComplete = entries.some((entry) => {
    const woNumber = String(entry?.woNumber || "").trim();
    const description = String(entry?.description || "").trim();
    const workHours = String(entry?.workHours || "").trim();
    return woNumber && description && workHours;
  });

  if (!hasAtLeastOneComplete) {
    return {
      message: "Please add at least one work entry with W/O Number, Description, and Work Hours.",
      invalidWorkHoursRows: [],
      invalidDate: false
    };
  }

  const invalidRow = entries.findIndex((entry) => {
    const woNumber = String(entry?.woNumber || "").trim();
    const description = String(entry?.description || "").trim();
    const workHours = String(entry?.workHours || "").trim();
    const hasAny = woNumber || description || workHours;
    const hasAll = woNumber && description && workHours;
    return hasAny && !hasAll;
  });

  if (invalidRow >= 0) {
    return {
      message: `Row ${invalidRow + 1} is incomplete. Fill W/O Number, Description, and Work Hours.`,
      invalidWorkHoursRows: [],
      invalidDate: false
    };
  }

  const invalidWoRow = entries.findIndex((entry) => {
    const woNumber = String(entry?.woNumber || "").trim();
    return woNumber && !SIX_DIGIT_REGEX.test(woNumber);
  });

  if (invalidWoRow >= 0) {
    return {
      message: `Row ${invalidWoRow + 1}: W/O Number must be exactly 6 digits.`,
      invalidWorkHoursRows: [],
      invalidDate: false
    };
  }

  const invalidWorkHoursRows = [];
  entries.forEach((entry, index) => {
    const workHours = String(entry?.workHours || "").trim();
    if (workHours && !NUMERIC_WORK_HOURS_REGEX.test(workHours)) {
      invalidWorkHoursRows.push(index);
    }
  });
  if (invalidWorkHoursRows.length > 0) {
    return {
      message: `Row ${invalidWorkHoursRows[0] + 1}: Work Hours must be a number only (e.g. 9 or 9.5).`,
      invalidWorkHoursRows,
      invalidDate: false
    };
  }

  return { message: "", invalidWorkHoursRows: [], invalidDate: false };
}

function App() {
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [uploadStatus, setUploadStatus] = useState("");
  const [isDragOver, setIsDragOver] = useState(false);
  const [isExtracting, setIsExtracting] = useState(false);
  const [error, setError] = useState("");
  const [warnings, setWarnings] = useState([]);
  const [rawText, setRawText] = useState("");
  const [timesheet, setTimesheet] = useState(emptyData);
  const [confirmedData, setConfirmedData] = useState(null);
  const [submittedJson, setSubmittedJson] = useState("");
  const [isSavingToSheet, setIsSavingToSheet] = useState(false);
  const [sheetSaveMessage, setSheetSaveMessage] = useState("");
  const [invalidWorkHoursRows, setInvalidWorkHoursRows] = useState([]);
  const [invalidDate, setInvalidDate] = useState(false);
  const cameraInputRef = useRef(null);
  const fileInputRef = useRef(null);
  useEffect(() => {
    if (!file) {
      setPreviewUrl("");
      return undefined;
    }

    const objectUrl = URL.createObjectURL(file);
    setPreviewUrl(objectUrl);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [file]);

  const handleIncomingFile = (selected) => {
    if (!selected) {
      setUploadStatus("No file selected.");
      return;
    }

    if (!String(selected.type || "").startsWith("image/")) {
      setError("Please select an image file (JPG, PNG, HEIC, etc.).");
      setUploadStatus("");
      return;
    }

    setError("");
    setUploadStatus(`Selected ${selected.name}. Starting extraction...`);
    setFile(selected);
    setInvalidWorkHoursRows([]);
    setInvalidDate(false);
    void handleExtract(selected);
  };

  const handleFileSelection = (event) => {
    const selected = event.target.files?.[0] || null;
    handleIncomingFile(selected);
    // Reset so selecting the same image still fires events.
    event.target.value = "";
  };

  const handleUseCamera = () => {
    if (cameraInputRef.current) {
      cameraInputRef.current.value = "";
      cameraInputRef.current.click();
    }
  };

  const handleChooseFile = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
      fileInputRef.current.click();
    }
  };

  const handleDragOver = (event) => {
    event.preventDefault();
    setIsDragOver(true);
  };

  const handleDragEnter = (event) => {
    event.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = (event) => {
    event.preventDefault();
    setIsDragOver(false);
  };

  const handleDrop = (event) => {
    event.preventDefault();
    setIsDragOver(false);
    const selected = event.dataTransfer?.files?.[0] || null;
    handleIncomingFile(selected);
  };

  const handleExtract = async (selectedFile = file) => {
    if (!selectedFile) {
      return;
    }

    setError("");
    setUploadStatus("Extracting data from image...");
    setWarnings([]);
    setSubmittedJson("");
    setConfirmedData(null);
    setSheetSaveMessage("");
    setIsExtracting(true);

    try {
      const data = await extractTimesheet(selectedFile);
      setTimesheet({
        timesheetNo: data.timesheetNo || "",
        name: data.name || "",
        date: data.date || "",
        shift: data.shift || "",
        signature1: data.signature1 || "",
        signature2: data.signature2 || "",
        entries: Array.isArray(data.entries) && data.entries.length > 0 ? data.entries : [emptyEntry()]
      });
      setWarnings(Array.isArray(data.warnings) ? data.warnings : []);
      setRawText(data.rawText || "");
      setInvalidWorkHoursRows([]);
      setInvalidDate(false);
      setUploadStatus(`Extracted data from ${selectedFile.name}.`);
    } catch (err) {
      setError(err.message || "Could not extract the timesheet.");
      setUploadStatus("");
    } finally {
      setIsExtracting(false);
    }
  };

  const updateTopLevelField = (field, value) => {
    if (field === "date") {
      setInvalidDate(false);
    }
    setTimesheet((prev) => ({ ...prev, [field]: value }));
  };

  const updateEntry = (index, field, value) => {
    if (field === "workHours") {
      setInvalidWorkHoursRows((prev) => prev.filter((rowIndex) => rowIndex !== index));
    }
    setTimesheet((prev) => {
      const nextEntries = prev.entries.map((entry, i) =>
        i === index ? { ...entry, [field]: value } : entry
      );
      return { ...prev, entries: nextEntries };
    });
  };

  const addRow = () => {
    setTimesheet((prev) => ({ ...prev, entries: [...prev.entries, emptyEntry()] }));
  };

  const removeRow = (index) => {
    setTimesheet((prev) => {
      const filtered = prev.entries.filter((_, i) => i !== index);
      return { ...prev, entries: filtered.length > 0 ? filtered : [emptyEntry()] };
    });
  };

  const handleConfirm = () => {
    const validation = validateTimesheetData(timesheet);
    if (validation.message) {
      setError(validation.message);
      setInvalidWorkHoursRows(validation.invalidWorkHoursRows);
      setInvalidDate(validation.invalidDate);
      setConfirmedData(null);
      setSubmittedJson("");
      return;
    }

    const cleaned = {
      ...timesheet,
      shift: normalizeShiftCode(timesheet.shift),
      entries: timesheet.entries.filter(
        (entry) => entry.woNumber || entry.description || entry.workHours
      )
    };
    setError("");
    setInvalidWorkHoursRows([]);
    setInvalidDate(false);
    setConfirmedData(cleaned);
    setSubmittedJson(JSON.stringify(cleaned, null, 2));
    setSheetSaveMessage("");
  };

  const handleSaveToSheet = async () => {
    if (!confirmedData || isSavingToSheet) {
      return;
    }

    const validation = validateTimesheetData(confirmedData);
    if (validation.message) {
      setError(validation.message);
      setInvalidWorkHoursRows(validation.invalidWorkHoursRows);
      setInvalidDate(validation.invalidDate);
      return;
    }

    setIsSavingToSheet(true);
    setSheetSaveMessage("");
    setError("");
    try {
      const result = await appendTimesheetToSheet(confirmedData, file);
      setSheetSaveMessage(
        `Saved ${result.appendedRows} row(s) to tab "${result.sheetTitle}".${
          result.uploadedImage ? ` Archived image "${result.uploadedImage.fileName}".` : ""
        }`
      );
    } catch (err) {
      setError(err.message || "Failed to save to Google Sheet.");
    } finally {
      setIsSavingToSheet(false);
    }
  };

  return (
    <main className="page">
      <section className="card">
        <h1>Timesheet OCR Validator</h1>
        <p className="subtle">
          Upload a timesheet image, validate OCR output, edit anything needed, and confirm the final JSON.
        </p>

        <div className="uploadRow">
          <input
            ref={cameraInputRef}
            id="cameraInput"
            type="file"
            accept="image/*"
            capture="environment"
            onClick={(event) => {
              event.currentTarget.value = "";
            }}
            onInput={handleFileSelection}
            onChange={handleFileSelection}
            style={{ display: "none" }}
          />
          <input
            ref={fileInputRef}
            id="fileInput"
            type="file"
            accept="image/*"
            onClick={(event) => {
              event.currentTarget.value = "";
            }}
            onInput={handleFileSelection}
            onChange={handleFileSelection}
            style={{ display: "none" }}
          />
          <button type="button" className="primaryBtn" onClick={handleUseCamera}>
            Use Camera
          </button>
          <button type="button" className="primaryBtn" onClick={handleChooseFile}>
            Choose File
          </button>
        </div>
        <div
          className={`dropZone ${isDragOver ? "active" : ""}`}
          onDragOver={handleDragOver}
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <p>Drag and drop your timesheet image here (desktop)</p>
        </div>
        <p className="subtle">
          On mobile, choose camera or file. {file ? `Selected: ${file.name}` : "No file selected yet."}
        </p>
        {uploadStatus && <p className="subtle">{uploadStatus}</p>}
        {isExtracting && <p className="subtle">Extracting data from image...</p>}
        {previewUrl && (
          <div className="previewCard">
            <p className="previewTitle">Selected Image Preview</p>
            <img className="previewImage" src={previewUrl} alt="Selected timesheet preview" />
          </div>
        )}

        {error && <p className="error">{error}</p>}
        {warnings.length > 0 && (
          <div className="warnings">
            <strong>Warnings:</strong>
            <ul>
              {warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className="card">
        <h2>Header Fields</h2>
        <div className="grid4">
          <label>
            Timesheet No
            <input
              value={timesheet.timesheetNo}
              onChange={(event) => updateTopLevelField("timesheetNo", event.target.value)}
              placeholder="e.g. 943761"
            />
          </label>
          <label>
            Name
            <input
              value={timesheet.name}
              onChange={(event) => updateTopLevelField("name", event.target.value)}
              placeholder="Employee name"
            />
          </label>
          <label>
            Date
            <input
              className={invalidDate ? "inputError" : ""}
              value={timesheet.date}
              onChange={(event) => updateTopLevelField("date", event.target.value)}
              placeholder="DD/MM/YY"
            />
          </label>
          <label>
            Shift
            <input
              value={timesheet.shift}
              onChange={(event) => updateTopLevelField("shift", event.target.value)}
              placeholder="Day / Night / D/S / N/S"
            />
          </label>
        </div>
      </section>

      <section className="card">
        <h2>Work Entries</h2>
        <div className="tableWrap">
          <table>
            <thead>
              <tr>
                <th>W/O Number</th>
                <th>Description</th>
                <th>Work Hours</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {timesheet.entries.map((entry, index) => (
                <tr key={index}>
                  <td data-label="W/O Number">
                    <input
                      value={entry.woNumber}
                      onChange={(event) => updateEntry(index, "woNumber", event.target.value)}
                      placeholder="WO-001"
                    />
                  </td>
                  <td data-label="Description">
                    <input
                      value={entry.description}
                      onChange={(event) => updateEntry(index, "description", event.target.value)}
                      placeholder="Task description"
                    />
                  </td>
                  <td data-label="Work Hours">
                    <input
                      className={invalidWorkHoursRows.includes(index) ? "inputError" : ""}
                      value={entry.workHours}
                      onChange={(event) => updateEntry(index, "workHours", event.target.value)}
                      placeholder="8"
                    />
                  </td>
                  <td data-label="Actions">
                    <button
                      type="button"
                      className="danger rowActionBtn"
                      onClick={() => removeRow(index)}
                      aria-label={`Remove row ${index + 1}`}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="actionsRow">
          <button type="button" className="primaryBtn" onClick={addRow}>
            Add Row
          </button>
        </div>
      </section>

      <section className={`card ${invalidWorkHoursRows.length > 0 ? "confirmCardError" : ""}`}>
        <h2>Confirm</h2>
        {invalidWorkHoursRows.length > 0 && (
          <p className="confirmErrorHint">
            <span className="requiredMark">*</span> Work Hours can only be numeric (e.g. 9 or 9.5).
          </p>
        )}
        <div className="actionsRow">
          <button type="button" className="primaryBtn" onClick={handleConfirm}>
            Confirm Data
          </button>
          <button
            type="button"
            className="primaryBtn"
            onClick={handleSaveToSheet}
            disabled={!confirmedData || isSavingToSheet}
          >
            {isSavingToSheet ? "Saving..." : "Save to Google Sheet"}
          </button>
        </div>
        {sheetSaveMessage && <p>{sheetSaveMessage}</p>}
        {submittedJson && (
          <>
            <h3>Final JSON</h3>
            <pre>{submittedJson}</pre>
          </>
        )}
      </section>

      {rawText && (
        <section className="card">
          <h2>Raw OCR Text (Debug)</h2>
          <pre>{rawText}</pre>
        </section>
      )}
    </main>
  );
}

export default App;
