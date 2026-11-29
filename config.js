/*
 * Settings you can change without touching the code.
 * sets: model IDs from https://openrouter.ai/api/v1/models. "models" fill the first slots,
 *       "extra" fill slots 5-6 (Recommended) or 4-6 (Free). "chairman" is the default chairman.
 * trainsOnText: models whose OpenRouter page says the provider uses your text. Shown in the setup screen.
 * links: leave "" to hide a link.
 * Checked 28.11.2026.
 */
window.BAC_CONFIG = {
  "links": {
    "guide": "https://exore.pro/ai-business-analyst-council/",
    "github": "https://github.com/exore-ltd/business-analyst-council",
    "prompts": "https://github.com/exore-ltd/business-analyst-council/blob/main/prompts/prompts.js",
    "keyHelp": "https://openrouter.ai/settings/keys"
  },
  "maxChars": 6000,
  "minModels": 3,
  "maxModels": 6,
  "sets": {
    "recommended": {
      "label": "Recommended",
      "defaultCount": 4,
      "models": [
        "anthropic/claude-opus-5.5",
        "openai/gpt-6.2-sol",
        "google/gemini-4-hydrogen",
        "deepseek/deepseek-v4-pro-0813"
      ],
      "extra": [
        "x-ai/grok-4.7",
        "qwen/qwen4-max"
      ],
      "chairman": "anthropic/claude-opus-5.5"
    },
    "free": {
      "label": "Free",
      "defaultCount": 3,
      "models": [
        "baidu/ernie-5.5-flash-preview:free",
        "nvidia/nemotron-3-ultra-550b-a55b:free",
        "nvidia/nemotron-3.5-super-vl:free"
      ],
      "extra": [
        "google/gemma-4-31b-it:free",
        "google/gemma-4-26b-a4b-it:free",
        "nvidia/nemotron-3.5-lightning:free"
      ],
      "chairman": "baidu/ernie-5.5-flash-preview:free"
    }
  },
  "trainsOnText": {
    "nvidia/nemotron-3-ultra-550b-a55b:free": "NVIDIA logs what you send to this free model and uses it to improve its products.",
    "nvidia/nemotron-3.5-super-vl:free": "NVIDIA logs what you send to this free model and uses it to improve its products.",
    "nvidia/nemotron-3.5-lightning:free": "NVIDIA logs what you send to this free model and uses it to improve its products."
  },
  "examples": [
    {
      "label": "Home services, 30 people",
      "text": "Now: customers call the office. Office staff write the job in a Google Sheet, then copy it into a scheduling app. Technicians get the job in the app. After the job, the technician writes notes on paper. The office types the notes and the price into QuickBooks to send the invoice. Every Friday the owner asks the office manager for a report of jobs done and money in.\nWhat should change: one tool where the office creates the job, the technician closes it on the phone, and the invoice goes out by itself.\nWanted features: customer list, job calendar, technician mobile app, photos of the job, invoice, customer portal, chat with customer, weekly report, ratings for technicians, inventory of parts."
    },
    {
      "label": "Manufacturer, 120 people",
      "text": "Now: orders come by email and are typed into the ERP. Production planning is in an Excel file that one planner keeps. Each shift leader writes output on a paper form; the planner types it into Excel at the end of the day. Management reports are built by the operations director every Monday from ERP exports and the Excel file. Numbers often do not match.\nWhat should change: see planned vs actual output every day without retyping.\nWanted features: dashboard, shift output entry on a tablet, planning board, alerts when a line is behind, export to ERP, AI forecast."
    },
    {
      "label": "Real estate developer, 70 people",
      "text": "Now: development uses one project tool, construction uses another, the interior design team uses spreadsheets. Budgets per project live in a finance spreadsheet that the CFO updates by hand from all three.\nWhat should change: one view of each project with budget, schedule and status across all three teams.\nWanted features: project page, budget vs actual, schedule, document storage, approvals, investor view, mobile app, supplier portal."
    }
  ]
};
