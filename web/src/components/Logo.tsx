export function Logo({ size = 36 }: { size?: number }) {
  return <img src="/ai-gateway.svg" width={size} height={size} alt="AI Gateway" style={{ display: "block", flex: "none" }} />;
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
  const [, name, color, letter] = p ?? [null, "Model", "#6b7280", "â—†"];
  return (
    <span className="who" title={name}>
      <i className="pbadge" style={{ background: color }}>{letter}</i>{model}
    </span>
  );
}
