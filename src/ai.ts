// 手元の AI（llama-server・OpenAI と同じ形の入口）を呼ぶ
export interface ChatMessage { role: 'system' | 'user'; content: string }

/** 返事を1かけらずつ onPiece に渡し、最後に全文と書き出しまでの ms を返す */
export async function streamChat(url: string, messages: ChatMessage[], onPiece: (s: string) => void, signal?: AbortSignal, maxTokens = 300): Promise<{ text: string; firstMs: number | null; totalMs: number }> {
  const t0 = Date.now();
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, temperature: 0.1, max_tokens: maxTokens, stream: true, chat_template_kwargs: { enable_thinking: false } }),
    signal,
  });
  if (!res.ok || !res.body) throw new Error(`手元の AI が ${res.status} を返しました`);
  const dec = new TextDecoder();
  let buf = '';
  let text = '';
  let firstMs: number | null = null;
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data: ') || line === 'data: [DONE]') continue;
      const piece: string = JSON.parse(line.slice(6)).choices?.[0]?.delta?.content ?? '';
      if (!piece) continue;
      if (firstMs === null) firstMs = Date.now() - t0;
      text += piece;
      onPiece(piece);
    }
  }
  return { text, firstMs, totalMs: Date.now() - t0 };
}

/** まとめて1回で返事をもらう（夜の見直し用。考える分の長さを多めに取る） */
export async function askOnce(url: string, messages: ChatMessage[], signal?: AbortSignal, maxTokens = 3000): Promise<string> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, temperature: 0.1, max_tokens: maxTokens, response_format: { type: 'json_object' } }),
    signal,
  });
  if (!res.ok) throw new Error(`夜の AI が ${res.status} を返しました`);
  const d = await res.json() as { choices?: { message?: { content?: string } }[] };
  return d.choices?.[0]?.message?.content ?? '';
}
