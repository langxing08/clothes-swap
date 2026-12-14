// Kept as a thin re-export: the swap engine moved to provider.mjs, which
// switches OpenAI | fal by GENERATE_PROVIDER. Existing imports keep working.

export { generateSwap } from "./provider.mjs";
