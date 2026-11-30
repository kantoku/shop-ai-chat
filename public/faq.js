// お店の今あるサイトに貼る Q&A の部品。お店の人が管理画面で答えた「よくある質問」を並べる
//   <div id="shop-ai-faq"></div>
//   <script src="https://チャットの URL/faq.js" defer></script>
// 中身は /api/faq から読むので、管理画面で答えを足すと、サイトの Q&A にもすぐ出る（字は全部 textContent で入れる）
(() => {
  const me = document.currentScript;
  if (!me) return;
  const base = new URL(me.dataset.api || me.src, location.href).origin;
  const box = document.getElementById(me.dataset.target || 'shop-ai-faq');
  if (!box) return;
  fetch(base + '/api/faq')
    .then((r) => (r.ok ? r.json() : []))
    .then((list) => {
      box.replaceChildren();
      if (!Array.isArray(list) || !list.length) return;
      const dl = document.createElement('dl');
      dl.className = 'shop-ai-faq';
      for (const f of list) {
        const dt = document.createElement('dt');
        dt.textContent = 'Q. ' + String(f.question);
        const dd = document.createElement('dd');
        dd.textContent = 'A. ' + String(f.answer);
        dl.append(dt, dd);
      }
      box.append(dl);
    })
    .catch(() => { /* 読めないときは何も出さない（サイトの表示を壊さない） */ });
})();
