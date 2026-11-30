# shop-ai-chat

お店のホームページに置く AI チャット。手元のパソコンの AI（llama.cpp）が、お店の資料だけを見て答える。答えられなかった質問は記録に残り、管理画面でお店の人が答える。人が答えたものだけが「よくある質問」に入り、チャット・Q&A のページ・今あるサイト向けの API（/api/faq）にすぐ出る。今あるサイトには widget.js・faq.js を1行ずつ貼って付ける（2026-11-30 本人「夜のAI無くそうか」「すぐに今あるサイトに使えるように」で夜の見直しを外した）。sns-tool の t-057 で作った（2026-11-30）。

## 技術スタック

- Node.js 24 ＋ TypeScript（そのまま `node src/*.ts` で動かす）／記録は `node:sqlite`。**ライブラリを足さない**
- AI: llama.cpp の llama-server・Qwen3.5-9B（`127.0.0.1:8091`）。グラボ約5.6GB（8GB で足りる）
- 外からは Cloudflare のトンネル（cloudflared）で、チャットの 8792 番だけをつなぐ

## よく使うコマンド

```bash
npm start                      # チャット http://127.0.0.1:8792 ・管理画面 http://127.0.0.1:8793（このパソコンの中だけ）
npm test                       # テスト（node --test）
npm run check:done             # 完了の前に必ず（exit 0 で完了）
# 手元の AI（チャット用）: ~/ai/llama.cpp/llama-server.exe -m ~/ai/llm_models/qwen35_9b/Qwen3.5-9B-Q4_K_M.gguf -ngl 99 -c 8192 --host 127.0.0.1 --port 8091
# 外につなぐ（試し）: ~/ai/tools/cloudflared/cloudflared.exe tunnel --url http://127.0.0.1:8792   ← 使い終わったら必ず止める
```

## ファイル構成

- `src/config.ts` ポート・場所・お店の名前・回数の制限の真値
- `src/chat-server.ts` お客さん向け（`/api/chat`・`/api/faq`・`/api/info`・`/qa.html`・`public/`）。`src/admin-server.ts` 管理画面（127.0.0.1 だけ）
- `public/widget.js` 今あるサイトに貼るチャットの部品（Shadow DOM）。`public/faq.js` Q&A の部品
- `src/qa-page.ts` ご案内と Q&A のページ。`src/pii.ts` 電話番号・メール・URL の見つけ方
- `src/rules.ts` AI への決まり・アレルギーなど答えない質問・「資料に無い」の見分け
- `src/db.ts` 記録（questions・faq・blocked_words）
- `資料/` お店の資料（AI が読む）。`public/` チャットのページ。`admin/` 管理画面
- `data/` 記録と log（git に入れない）

## 重要なルール

- **管理画面・回数の制限・資料に触るコードを変えたら security-reviewer を必ず通す**（管理画面・お客さんの入力を扱う）
- **管理画面はトンネルに載せない。** 外に出すのは 8792 番（チャット）だけ。管理画面は Host と Origin をこのパソコンの中に限っている（`isFromAdminPage`）
- **アレルギーなど、間違えると体に関わる質問は AI に答えさせない**（`needsFixedReply`）。網は完ぺきではないので、記録を読んで言葉を足す
- **お客さんへの答えを AI が勝手に資料へ足さない。** 「よくある質問」に入るのは管理画面で人が答えたものだけ
- **widget.js はお店のサイトの権限で動く。** お店のサイトに写して置き `data-api` で指すか、チャットのサーバーから読むならお店の独自ドメインの名前付きトンネルだけ（試し用の trycloudflare の URL を貼らせない）
- **資料の公開しない節も AI には渡る。** 秘密は資料に書かない（聞き出されれば出る）
- **チャットの API を呼べるサイトは `ALLOWED_ORIGINS` で決める。** `*` にしない（よそのサイトに勝手に付けられ、このパソコンの AI を使われる）。読み取りだけの `/api/faq`・`/api/info` は `*` でよい（公開してよい中身だけ）
- 試しの流し（負荷など）は `ALLOW_LOAD_TEST=1` で起動し、`X-Load-Test: 1` を付けて記録で見分ける。**トンネル経由では効かない・回数の制限も外れない**（2026-11-30 security-reviewer の指摘で直した）。本物のお客さんの声・個人情報で試さない（架空の喫茶しろねこで試す）
- お客さんの文は信用しない。管理画面の「よくある質問」の欄にお客さんの文を最初から入れない（中に AI への指示を書かれることがある）
- 記録は電話番号・メールを伏せて保存し、90日で消す（`CONFIG.keepDays`）
- **資料の `CONFIG.publicSections` の節は、ご案内のページ（/qa.html）にそのまま出て、Google にも読まれる。** AI にだけ伝えたいことは別の節か `###` の下に書く。アレルギーの行はページでも中身を出さない
- ⚠️ 防げていないこと: 1人の割合の上限は入れていない。本番では Cloudflare 側の回数の制限（WAF）も使う
- アレルギーの網は言葉で見るので完ぺきではない。新しいすり抜けを見つけたら `src/rules.ts` に足し、`src/security.test.ts` に言い方を足す
- 公開の URL（トンネル）は試しの間だけ開け、終わったら閉じる（開けている間は誰でもこのパソコンの AI を使える）
