import axios from "axios";

const OPENAI_URL = "https://api.openai.com/v1/chat/completions";

function fileToDataUrl(file) {
  const mimeType = file.mimetype || "image/png";
  const base64 = file.buffer.toString("base64");
  return `data:${mimeType};base64,${base64}`;
}

function parseJsonFromModelOutput(content) {
  if (!content) {
    throw new Error("Model returned empty response.");
  }

  const trimmed = content.trim();

  try {
    return JSON.parse(trimmed);
  } catch (_error) {
    // try fenced json block
  }

  const fencedMatch = trimmed.match(/```json\s*([\s\S]*?)```/i) || trimmed.match(/```([\s\S]*?)```/);
  if (fencedMatch?.[1]) {
    return JSON.parse(fencedMatch[1].trim());
  }

  // final attempt: first JSON object in text
  const objectMatch = trimmed.match(/\{[\s\S]*\}/);
  if (objectMatch?.[0]) {
    return JSON.parse(objectMatch[0]);
  }

  throw new Error("Could not parse JSON from model response.");
}

export async function extractTimesheetWithOpenAI(imageFile) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error("Missing OPENAI_API_KEY in environment.");
  }

  const model = process.env.OPENAI_MODEL || "gpt-4.1-mini";

  const response = await axios.post(
    OPENAI_URL,
    {
      model,
      temperature: 0,
      messages: [
        {
          role: "system",
          content:
            "You extract data from maintenance timesheet photos. Return only valid JSON, no markdown."
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text:
                "Extract Timesheet No (top-right No.), Name, Date, Shift, Signature 1, Signature 2, and table rows with columns W/O number, Description, work hours. " +
                "Use empty string for unknown values. If unsure, do best effort. " +
                "Return EXACTLY this JSON schema: " +
                '{"timesheetNo":"", "name":"", "date":"", "shift":"", "signature1":"", "signature2":"", "entries":[{"woNumber":"","description":"","workHours":""}]}.'
            },
            {
              type: "image_url",
              image_url: { url: fileToDataUrl(imageFile) }
            }
          ]
        }
      ]
    },
    {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      timeout: 90000
    }
  );

  const content = response?.data?.choices?.[0]?.message?.content;
  const parsed = parseJsonFromModelOutput(content);

  return {
    parsed,
    rawText: typeof content === "string" ? content : JSON.stringify(content || {}),
    model
  };
}
