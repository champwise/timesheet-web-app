const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "/api";

export async function extractTimesheet(file) {
  const formData = new FormData();
  formData.append("file", file);

  let response;
  try {
    response = await fetch(`${API_BASE_URL}/extract`, {
      method: "POST",
      body: formData
    });
  } catch (_error) {
    throw new Error(
      `Could not reach backend at ${API_BASE_URL}. Make sure backend is running. If testing on phone, open frontend using your PC LAN IP and keep both servers running.`
    );
  }

  let data = {};
  try {
    data = await response.json();
  } catch (_error) {
    if (!response.ok) {
      throw new Error(`Extraction failed (${response.status}). Backend returned a non-JSON response.`);
    }
  }

  if (!response.ok) {
    throw new Error(data.error || "Extraction failed.");
  }

  return data;
}

export async function appendTimesheetToSheet(timesheet, file) {
  const formData = new FormData();
  formData.append("payload", JSON.stringify(timesheet));
  if (file) {
    formData.append("file", file);
  }

  let response;
  try {
    response = await fetch(`${API_BASE_URL}/append-sheet`, {
      method: "POST",
      body: formData
    });
  } catch (_error) {
    throw new Error(
      `Could not reach backend at ${API_BASE_URL}. Make sure backend is running. If testing on phone, open frontend using your PC LAN IP and keep both servers running.`
    );
  }

  let data = {};
  try {
    data = await response.json();
  } catch (_error) {
    if (!response.ok) {
      throw new Error(`Save failed (${response.status}). Backend returned a non-JSON response.`);
    }
  }

  if (!response.ok) {
    throw new Error(data.error || "Failed to save to Google Sheet.");
  }

  return data;
}
