// Words the site's own code writes for a visitor: tool labels and states, the
// chrome's menu words, the contact form's status lines, honest notes about what
// is switched off. The pages' copy itself lives in content/*.json (approved);
// these strings cover only what code says. A page passes
// uiStringsFor(language) to its client components as props — a client
// component never imports lib/site-config.

export const en = {
  chrome: {
    menuLabel: "Menu",
    skipToContent: "Skip to content",
  },
  faqTitle: "Questions people ask",
  legal: {
    backTitle: "Try it on a photo of your own",
    backLine: "One free swap a day, no account needed — the result is yours to download.",
    backAction: "Swap my clothes",
  },
  tool: {
    regionLabel: "AI clothes swap tool",
    photoLabel: "Your photo",
    photoHint: "Use a clear photo of one person facing the camera.",
    keepFileLabel: "Keep a copy for 7 days to improve quality",
    dropText: "Drop a photo of the person here, or",
    choosePhoto: "Choose file",
    changePhoto: "Change photo",
    photoFieldLabel: "Photo of the person",
    presetsLabel: "Outfit",
    presets: { "white-tshirt": "White t-shirt", "black-tshirt": "Black t-shirt", "grey-hoodie": "Grey hoodie", "navy-dress": "Navy dress", "brown-jacket": "Brown jacket" },
    presetHint: "Pick one — or bring your own outfit below.",
    uploadGarment: "Upload garment image",
    garmentLabel: "Garment image",
    garmentHint: "A clear photo of the outfit works best.",
    chooseGarment: "Choose garment image",
    changeGarment: "Change garment image",
    promptLabel: "Or describe it",
    promptPlaceholder: "e.g. a black hoodie",
    promptHint: "Describe the outfit when no preset or garment image fits.",
    moreOptions: "More options",
    sliders: {
      size: { label: "Garment size", hint: "How much of the outfit shows, head to toe." },
      rotation: { label: "Rotation", hint: "Tilts a reference garment a few degrees." },
      blend: { label: "Blend with photo", hint: "How softly the outfit meets the photo." },
    },
    primaryNotReady: "Add your photo to start",
    primaryReady: "Generate swap",
    primaryWorking: "Swapping…",
    primaryAgain: "Swap again",
    notReadyToast: "Add your photo first — that is the one thing a swap needs.",
    workingTitle: "Swapping your outfit",
    stages: ["Reading your photo", "Preparing the outfit", "Generating the swap", "Finishing the photo"],
    workingMeta: "Takes about 30–60 seconds. Keep this tab open — the swap runs on the server.",
    privacyLine: "Photos upload to this site's server, never publish, and delete when the swap finishes — the switch keeps a copy for 7 days.",
    mirrorTitle: "Your swapped photo",
    mirrorEmpty: "The result lands here — same person, new outfit.",
    download: "Download PNG",
    compareLabel: "Compare before and after",
    // Serializable templates ({placeholder} filled by the client) — a strings
    // object crosses the server→client boundary, so it holds no functions.
    compareReadout: "{before}% before · {after}% after",
    resultPresetCaption: "Swapped into the {preset} preset",
    resultGarmentCaption: "Wearing the garment from your reference image",
    resultPromptCaption: "Swapped into: “{prompt}”",
    startOver: "Start over",
    allowanceLine: "1 free swap a day without an account — the meter resets the next day.",
    errorTitle: "The swap did not run",
    errorGeneric: "Something went wrong on the server. Your allowance was not used — try again.",
    errorFileType: "That file type is not supported. Use a JPG, PNG or WebP photo.",
    errorTooLarge: "That photo is over 15 MB. Use a smaller one.",
    errorAllowanceDay: "You have used your free swap for today.",
    errorAllowanceMonth: "You have used this month's 30 free swaps.",
    errorAllowanceDetail: "Sign in with Google to get 30 swaps a month — still free, no card needed.",
    errorNotConnected: "The swap service is not connected yet.",
    errorNotConnectedDetail:
      "The owner's image key is missing, so swaps are paused. Everything else on the page works — please check back soon.",
    signInCta: "Sign in with Google",
    waitOfferTitle: "While the swap runs",
    waitOffer: "Runs are free in the beta. A paid plan with faster lanes and more daily swaps is planned — nothing to buy today.",
    waitDismiss: "Hide this note",
    compareBefore: "Before",
    compareAfter: "After",
    remainingAfter: {
      zero: "That was your free swap for today — the result stays downloadable.",
      one: "1 free swap left today.",
      many: "{n} free swaps left today.",
    },
  },
  pricing: {
    pausedNote: "Buying is paused while payment setup finishes — the plans below show exactly what each tier includes, at the prices listed.",
    billingMonthly: "Monthly",
    billingYearly: "Yearly (save up to 14%)",
    factsChecked: "Plan facts checked",
    groupMonthly: "Monthly",
    groupYearly: "Yearly",
    groupOneTime: "One-time",
    getStarter: "Get Starter — $4.99 first month",
    choosePlan: "Choose this plan",
  },
  contact: {
    formTitle: "Send a message",
    formLead: "A reply goes to your email within two working days.",
    nameLabel: "Your name",
    namePlaceholder: "Optional",
    emailLabel: "Your email",
    emailPlaceholder: "you@example.com",
    subjectLabel: "What it's about",
    subjectPlaceholder: "Choose a topic",
    subjectOptions: ["A result that looks wrong", "A billing question", "A privacy request", "Something else"],
    messageLabel: "Your message",
    messagePlaceholder: "What you did, what you expected, what happened.",
    submit: "Send the message",
    sending: "Sending…",
    stored: "Thanks — your message is stored. A reply goes to your email within two working days.",
    error: "The message did not reach the owner. Please try again in a minute.",
    invalid: "Check the fields: a valid email and a short message are needed.",
    rateLimited: "A few messages already arrived from your address this hour — please try again later.",
  },
};

export type UiStrings = typeof en;

/** One map per language; the site publishes in English today. */
export function uiStringsFor(_language?: string): UiStrings {
  return en;
}
