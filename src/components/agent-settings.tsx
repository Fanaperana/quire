// Settings → Agents → Agent in Quire: which backend the Agent panel uses, and its model.
import { useEffect, useState, type ReactNode } from 'react';
import { Input, SectionLabel, Select } from '@/components/ui';
import { api, type AgentBackend, type AgentStatus, type AppSettings } from '@/lib/api';

function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center gap-3 py-1 text-[13px]">
      <div className="min-w-0 flex-1">
        <div>{label}</div>
        {hint && <div className="text-[11.5px] text-faint">{hint}</div>}
      </div>
      <div className="flex w-56 shrink-0 items-center justify-end">{children}</div>
    </div>
  );
}

/** A text field that saves when it loses focus or on Enter. */
function Text({ value, placeholder, label, onSave }: { value: string; placeholder: string; label: string; onSave(v: string): void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return <Input aria-label={label} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onSave(v.trim())} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} className="h-8 w-full" />;
}

export function AgentChatSettings({ settings, save }: { settings: AppSettings | null; save(s: AppSettings): Promise<void> | void }) {
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const url = settings?.ollama_url;
  useEffect(() => void api.agentStatus().then(setStatus, () => setStatus(null)), [url]);
  if (!settings) return null;
  const backend = settings.agent_backend;
  const models = status?.ollama ?? [];

  return (
    <div>
      <SectionLabel>Agent in Quire</SectionLabel>
      <Row
        label="Backend"
        hint={backend === 'claude_code' ? (status && !status.claude ? 'Claude Code is not installed: get it from claude.com/code and sign in once.' : 'Uses your Claude Code sign-in. The notes it reads go to Anthropic.') : 'A model on this PC: your notes stay here.'}
      >
        <Select aria-label="Agent backend" value={backend} onChange={(e) => void save({ ...settings, agent_backend: e.target.value as AgentBackend })} className="w-full">
          <option value="claude_code">Claude Code</option>
          <option value="ollama">Ollama</option>
        </Select>
      </Row>
      {backend === 'claude_code' ? (
        <Row label="Model" hint="Empty: Claude Code's default. For example sonnet, opus or haiku.">
          <Text label="Claude model" value={settings.claude_model} placeholder="default" onSave={(claude_model) => void save({ ...settings, claude_model })} />
        </Row>
      ) : (
        <>
          <Row label="Ollama address" hint={status?.ollama ? `Running, ${models.length} models` : 'Not answering: start Ollama.'}>
            <Text label="Ollama address" value={settings.ollama_url} placeholder="http://127.0.0.1:11434" onSave={(ollama_url) => void save({ ...settings, ollama_url: ollama_url || 'http://127.0.0.1:11434' })} />
          </Row>
          <Row label="Model" hint="It must support tools, for example qwen3 or llama3.1. Add one with `ollama pull`.">
            {models.length > 0 ? (
              <Select aria-label="Ollama model" value={settings.ollama_model} onChange={(e) => void save({ ...settings, ollama_model: e.target.value })} className="w-full">
                {models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </Select>
            ) : (
              <Text label="Ollama model" value={settings.ollama_model} placeholder="qwen3" onSave={(ollama_model) => void save({ ...settings, ollama_model })} />
            )}
          </Row>
        </>
      )}
    </div>
  );
}
