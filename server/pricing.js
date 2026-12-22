// Harga USD per 1 juta token, dicek 22 Desember 2026.
// Sumber: https://platform.claude.com/docs/en/about-claude/pricing
// Hanya untuk perkiraan di aplikasi. Tagihan resmi ada di Claude Console.
const PRICES = {
  'claude-sonnet-5-6': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  'claude-opus-5-6': { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  'claude-haiku-5-5': {
    input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01,
    long: { over: 100_000, input: 0.5, output: 2.5, cacheWrite: 0.625, cacheRead: 0.05 },
  },
};

// Model yang tidak dikenal dihitung mahal, supaya batas bulanan tidak jebol.
const UNKNOWN = { input: 8, output: 40, cacheWrite: 10, cacheRead: 0.8 };

export function estimateCost(model, usage) {
  if (!usage) return 0;
  const input = usage.input_tokens ?? 0;
  const output = usage.output_tokens ?? 0;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  let price = PRICES[model] ?? UNKNOWN;
  if (price.long && input + cacheWrite + cacheRead > price.long.over) price = price.long;
  return (input * price.input + output * price.output + cacheWrite * price.cacheWrite + cacheRead * price.cacheRead) / 1e6;
}
