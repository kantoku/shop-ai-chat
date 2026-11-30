// ご案内（ヘルプ）と Q&A のページを作る。中身はお店の資料と、お店の人が管理画面で答えた「よくある質問」だけ
// （AI の文やお客さんの文は入れない）。Google が読める形（FAQPage）も付ける
import { CONFIG } from './config.ts';
import type { FaqRow } from './db.ts';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** 資料の「## 見出し」と「- 項目: 内容」を、ご案内の節に分ける。
 *  出すのは CONFIG.publicSections の見出しの節だけ。小見出し（###）の下とコードの囲み（```）の中は出さない
 *  ⚠️ ページに出ない節も、チャットの AI には渡る。聞き出されれば出るので、秘密（仕入れ先・スタッフの名前など）は資料に書かない */
export function parseDoc(doc: string, publicSections: readonly string[] = CONFIG.publicSections): { title: string; items: { label: string; text: string }[] }[] {
  const sections: { title: string; items: { label: string; text: string }[] }[] = [];
  let open = false; // いまの行を出してよいか
  let fence = false;
  for (const raw of doc.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('```')) { fence = !fence; continue; }
    if (fence) continue;
    if (/^###/.test(line)) { open = false; continue; }
    const h = line.match(/^##\s+(.+)$/);
    if (h) {
      // かっこ書き（「メニュー（税込）」の「（税込）」）だけを外して、名前が同じときだけ出す（「基本（スタッフ向けメモ）」は出さない…とならないよう、かっこの中に「向け」「内部」「メモ」があれば出さない）
      const bare = h[1].replace(/[（(][^）)]*[）)]/g, '').trim();
      const note = /向け|内部|メモ|社外秘|非公開/.test(h[1]);
      open = !note && publicSections.includes(bare);
      if (open) sections.push({ title: h[1], items: [] });
      continue;
    }
    const it = line.match(/^-\s+(.+)$/);
    if (!it || !open || !sections.length) continue;
    // 区切りは「: 」（コロンと空白）か「：」だけ（「8:00」の時刻では分けない）
    const m = it[1].match(/^(.+?)(?::\s+|：)(.+)$/);
    const item = m ? { label: m[1], text: m[2] } : { label: '', text: it[1] };
    // アレルギーはチャットと同じく、ページでも中身を書かずにお店へ（資料が古いまま残って間違いが固定されないように）
    if (/アレルギー/.test(item.label + item.text)) {
      sections[sections.length - 1].items.push({ label: 'アレルギー', text: 'お店でスタッフにおたずねください' });
      continue;
    }
    sections[sections.length - 1].items.push(item);
  }
  return sections.filter((s) => s.items.length);
}

/** JSON をページの <script> に入れても、</script> などで抜け出せないようにする */
const safeJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

export function buildQaPage(doc: string, faq: FaqRow[]): string {
  const shop = esc(CONFIG.shopName);
  const help = parseDoc(doc).map((s) => `
  <section><h2>${esc(s.title)}</h2><dl>${s.items.map((i) => (i.label ? `<dt>${esc(i.label)}</dt><dd>${esc(i.text)}</dd>` : `<dd class="solo">${esc(i.text)}</dd>`)).join('')}</dl></section>`).join('');
  const qa = faq.length
    ? faq.map((f) => `<div class="qa"><p class="q">${esc(f.question)}</p><p class="a">${esc(f.answer)}</p></div>`).join('')
    : '<p class="empty">まだありません</p>';
  const ld = { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.question, acceptedAnswer: { '@type': 'Answer', text: f.answer } })) };
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ご案内とよくある質問｜${shop}</title>
<style>
body{margin:0;background:#faf6f0;color:#2b2622;font-family:'BIZ UDPGothic','Hiragino Sans','Noto Sans JP',sans-serif;font-synthesis:none;line-height:1.8}
main{max-width:720px;margin:0 auto;padding:20px 16px 60px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:18px;margin:28px 0 8px;border-bottom:2px solid #e2dbd2;padding-bottom:4px}
.lead{color:#7a6f66;font-size:14px;margin:0 0 8px}
dl{margin:0;display:grid;grid-template-columns:7em 1fr;gap:4px 12px}dt{color:#7a6f66}dd{margin:0}dd.solo{grid-column:1/3}
.qa{background:#fff;border:1px solid #e2dbd2;border-radius:12px;padding:12px 16px;margin:0 0 10px}
.q{font-weight:700;margin:0}.q::before{content:'Q. ';color:#7b5a3c}.a{margin:4px 0 0}.a::before{content:'A. ';color:#7b5a3c;font-weight:700}
.empty{color:#7a6f66}a{color:#7b5a3c}
</style>
<script type="application/ld+json">${safeJson(ld)}</script>
</head>
<body>
<main>
<h1>${shop} ご案内とよくある質問</h1>
<p class="lead">お店の案内と、お客さんからよくいただく質問への答えです。わからないことはチャットか、お電話でおたずねください。</p>
${help}
<h2 id="faq">よくある質問</h2>
${qa}
<p class="lead" style="margin-top:28px"><a href="/">チャットで聞く</a></p>
</main>
</body>
</html>
`;
}
