export function Logo({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-label="AI Gateway Observability" role="img">
      <defs>
        <linearGradient id="lg1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#4f8cff" /><stop offset="1" stopColor="#9b6bff" /></linearGradient>
      </defs>
      <rect width="48" height="48" rx="12" fill="url(#lg1)" />
      <path d="M10 34 L18 24 L25 29 L38 13" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="38" cy="13" r="3.4" fill="#fff" />
      <circle cx="18" cy="24" r="2.4" fill="#fff" opacity=".85" />
      <circle cx="25" cy="29" r="2.4" fill="#fff" opacity=".85" />
    </svg>
  );
}

const PROVIDERS: [RegExp, string, string, string][] = [
  [/claude|anthropic/i, "Anthropic", "#d97757", "A"],
  [/gpt|openai|o[134]-|davinci|text-embedding/i, "OpenAI", "#10a37f", "O"],
  [/llama|meta/i, "Meta", "#0866ff", "M"],
  [/mistral|mixtral/i, "Mistral", "#fa520f", "M"],
  [/phi|copilot|azure/i, "Microsoft", "#5e5ce6", "M"],
  [/gemini|gemma/i, "Google", "#4285f4", "G"],
  [/deepseek/i, "DeepSeek", "#4d6bfe", "D"],
];

export function ProviderBadge({ model }: { model: string }) {
  const p = PROVIDERS.find(([re]) => re.test(model));
  const [, name, color, letter] = p ?? [null, "Model", "#6b7280", "◆"];
  return (
    <span className="who" title={name}>
      <i className="pbadge" style={{ background: color }}>{letter}</i>{model}
    </span>
  );
}
