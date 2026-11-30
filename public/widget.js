// お店の今あるサイトに貼るチャットの部品。ページに次の1行を貼ると、右下に「チャットで聞く」が出る
//   <script src="/js/widget.js" data-api="https://chat.お店のドメイン" data-title="喫茶しろねこ" defer></script>
// ⚠️ この js はお店のサイトの権限で動く。できれば写しをお店のサイトに置き（上の例）、data-api でチャットのサーバーを指す。
//    チャットのサーバーから直接読むなら、お店の独自ドメインの名前付きトンネルのときだけ（試し用の trycloudflare の URL は貼らない）
// 質問は data-api（無ければこの js の置き場所）の /api/chat に送る。サーバー側で、そのサイトを ALLOWED_ORIGINS に入れておく
// 見た目は Shadow DOM の中に閉じ込めるので、サイトの CSS とぶつからない
(() => {
  const me = document.currentScript;
  // 2回読み込まれても1つだけ（ページの要素の id で上書きされないよう、Symbol で印を付ける）
  const MARK = Symbol.for('shop-ai-chat');
  if (!me || window[MARK]) return;
  window[MARK] = true;
  const base = new URL(me.dataset.api || me.src, location.href).origin;
  const title = me.dataset.title || 'チャット';
  const color = /^#[0-9a-f]{3,8}$/i.test(me.dataset.color || '') ? me.dataset.color : '#7b5a3c';

  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;z-index:2147483000;right:0;bottom:0';
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
:host{all:initial}
*{box-sizing:border-box;font-family:'BIZ UDPGothic','Hiragino Sans','Noto Sans JP',sans-serif}
#open{position:fixed;right:16px;bottom:16px;background:${color};color:#fff;border:0;border-radius:999px;padding:14px 20px;font-size:16px;box-shadow:0 4px 14px rgba(0,0,0,.2);cursor:pointer}
#panel{position:fixed;right:16px;bottom:16px;width:min(380px,calc(100vw - 32px));height:min(560px,calc(100vh - 32px));background:#f3efe9;border-radius:18px;box-shadow:0 6px 24px rgba(0,0,0,.25);display:none;flex-direction:column;overflow:hidden}
#panel.on{display:flex}
.top{display:flex;justify-content:space-between;align-items:center;padding:12px 16px;background:#fff;border-bottom:1px solid #e2dbd2;font-weight:700;color:#2b2622}
.top button{border:0;background:none;font-size:22px;color:#7a6f66;cursor:pointer}
#log{flex:1;overflow-y:auto;padding:14px 12px}
.msg{max-width:86%;padding:10px 14px;border-radius:16px;margin:8px 0;font-size:15px;line-height:1.7;white-space:pre-wrap;color:#2b2622}
.me{background:#eef2f7;margin-left:auto;border-bottom-right-radius:4px}
.ai{background:#fff;border-bottom-left-radius:4px}
.hint{font-size:12px;color:#7a6f66;text-align:center;margin:4px 0 8px;line-height:1.6}
form{display:flex;gap:8px;padding:10px 12px 14px;border-top:1px solid #e2dbd2;background:#fff}
input{flex:1;font-size:16px;padding:10px 12px;border:1px solid #d6cdc2;border-radius:10px}
form button{background:${color};color:#fff;border:0;border-radius:10px;padding:0 16px;font-size:15px;cursor:pointer}
</style>
<button id="open" type="button">チャットで聞く</button>
<section id="panel" aria-label="チャット">
  <div class="top"><span id="ttl"></span><button id="close" type="button" aria-label="閉じる">×</button></div>
  <div id="log">
    <div class="msg ai">こんにちは。営業時間・メニュー・予約などをお答えします。</div>
    <p class="hint">お答えはお店の案内をもとに AI が作っています。質問は改善のために保存します。お名前や電話番号は書かないでください</p>
  </div>
  <form id="f"><input id="q" autocomplete="off" placeholder="質問を入れてください" maxlength="300"><button>送る</button></form>
</section>`;
  const $ = (id) => root.getElementById(id);
  $('ttl').textContent = title;
  $('open').onclick = () => { $('panel').classList.add('on'); $('open').style.display = 'none'; $('q').focus(); };
  $('close').onclick = () => { $('panel').classList.remove('on'); $('open').style.display = ''; };

  const log = $('log');
  const bubble = (cls, text) => {
    const d = document.createElement('div');
    d.className = 'msg ' + cls;
    d.textContent = text;
    log.appendChild(d);
    log.scrollTop = log.scrollHeight;
    return d;
  };

  // 日本語の変換を確定する Enter では送らない
  let composing = false;
  const q = $('q');
  q.addEventListener('compositionstart', () => { composing = true; });
  q.addEventListener('compositionend', () => { setTimeout(() => { composing = false; }, 0); });
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229 || composing)) e.preventDefault(); });

  $('f').onsubmit = async (e) => {
    e.preventDefault();
    if (composing) return;
    const text = q.value.trim();
    if (!text) return;
    q.value = '';
    bubble('me', text);
    const a = bubble('ai', '…');
    try {
      const res = await fetch(base + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: text }) });
      if (!res.ok || !res.body) throw new Error(String(res.status));
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let out = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        out += dec.decode(value, { stream: true });
        a.textContent = out;
        log.scrollTop = log.scrollHeight;
      }
    } catch {
      a.textContent = 'ただいまチャットが使えません。お手数ですが、お電話でおたずねください。';
    }
  };
})();
