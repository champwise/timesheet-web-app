# OpenAI Vision Timesheet Local MVP

Single-page local app for extracting timesheet data from an uploaded image using an OpenAI vision model, then validating/editing the extracted fields before confirming.

## Features

- Upload a timesheet image (`.png`, `.jpg`, `.jpeg`)
- Extract `Timesheet No`, `Name`, `Date`, `Shift`
- Extract table rows with `W/O number`, `Description`, `work hours`
- Edit all extracted values in the browser
- Confirm and output final JSON
- Save one row per work entry to monthly Google Sheets
- No login/authentication

## Tech Stack

- Frontend: React + Vite
- Backend: Node + Express
- OCR: OpenAI vision model (`gpt-4.1-mini` by default)
- Sheets/Drive: Google Sheets API + Google Drive API (OAuth user token)

## Prerequisites

- Node.js 16+
- An OpenAI API key

## Setup

1. Install dependencies:

```bash
npm install --prefix frontend
npm install --prefix backend
```

2. Create backend env file:

```bash
copy .env.example backend\.env
```

3. Edit env file and set:

- `OPENAI_API_KEY=...`
- (Optional) `OPENAI_MODEL=gpt-4.1-mini`
- `GOOGLE_OAUTH_CLIENT_ID=...`
- `GOOGLE_OAUTH_CLIENT_SECRET=...`
- `GOOGLE_OAUTH_REFRESH_TOKEN=...`
- `GOOGLE_DRIVE_FOLDER_ID=...` (monthly spreadsheets are found/created in this folder)
- (Optional) `PORT=3001`
- (Optional) `CORS_ORIGIN=http://localhost:5173`

4. Enable both **Google Sheets API** and **Google Drive API** in your Google Cloud project.

5. Share your target Drive folder with the authenticated Google user account.

## Run Locally

Open two terminals:

1. Backend:

```bash
npm run dev --prefix backend
```

2. Frontend:

```bash
npm run dev --prefix frontend
```

Then open `http://localhost:5173`.

## Test On Phone (Same Wi-Fi)

1. Start backend and frontend:

```bash
npm run dev --prefix backend
npm run dev --prefix frontend
```

2. Find your PC LAN IP (Windows PowerShell):

```powershell
ipconfig
```

Use your Wi-Fi adapter IPv4 address (example: `192.168.1.42`).

3. On your phone (same Wi-Fi), open:

```text
http://<PC_LAN_IP>:5173
```

Example: `http://192.168.1.42:5173`

4. If it does not load, allow Node.js through Windows Firewall on Private networks and retry.

## API

- `GET /api/health` -> health check
- `POST /api/extract` -> multipart/form-data with `file` field
- `POST /api/append-sheet` -> JSON body with validated timesheet payload

Response shape:

```json
{
  "timesheetNo": "string",
  "name": "string",
  "date": "string",
  "shift": "string",
  "entries": [
    { "woNumber": "string", "description": "string", "workHours": "string" }
  ],
  "warnings": ["string"],
  "rawText": "string"
}
```

Append response shape:

```json
{
  "ok": true,
  "appendedRows": 3,
  "spreadsheetTitle": "FEBRUARY 2026 FGM TIMESHEETS",
  "spreadsheetId": "spreadsheet_id_here",
  "createdSpreadsheet": false,
  "sheetTitle": "Sheet1",
  "updatedRange": "Sheet1!A2:G4"
}
```

## Local Test Checklist

- Start backend and frontend without errors
- Upload at least two timesheet images with different layouts
- Verify extracted fields are prefilled when OCR finds them
- Verify manual edits can correct missing/incorrect OCR values
- Verify add/remove rows works in the work entries table
- Verify clicking Confirm produces valid JSON output
- Verify clicking Save to Google Sheet appends one row per work entry in the month spreadsheet

## Notes

- OCR quality varies by image quality/layout; this MVP intentionally keeps every field editable.
- API key stays server-side and is not exposed to the browser.
- Spreadsheet title is resolved from timesheet date as `MONTH YEAR FGM TIMESHEETS`.
- If monthly spreadsheet does not exist in the Drive folder, it is created automatically.
