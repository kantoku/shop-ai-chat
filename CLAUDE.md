# shop-ai-chat

お店のホームページに置く AI チャット。手元のパソコンの AI（llama.cpp）が、お店の資料だけを見て答える。答えられなかった質問は記録に残り、夜に正確な AI が見直して、管理画面でお店の人に聞く。人が答えたものだけが資料（よくある質問）に入る。sns-tool の t-057 で作った（2026-11-30）。

## 技術スタック

- Node.js 24 ＋ TypeScript（そのまま `node src/*.ts` で動かす）／記録は `node:sqlite`。**ライブラリを足さない**
- AI: llama.cpp の llama-server。チャットは Qwen3.5-9B（`127.0.0.1:8091`）、夜の見直しは gpt-oss-20b（`127.0.0.1:8094`）。16GB のグラボに2つ同時には載らないので、夜に入れ替える
- 外からは Cloudflare のトンネル（cloudflared）で、チャットの 8792 番だけをつなぐ

## よく使うコマンド

```bash
npm start                      # チャット http://127.0.0.1:8792 ・管理画面 http://127.0.0.1:8793（このパソコンの中だけ）
npm test                       # テスト（node --test）
npm run check:done             # 完了の前に必ず（exit 0 で完了）
pwsh -File scripts/nightly.ps1 # 夜の見直し（小さい AI を止め → gpt-oss で見直し → 小さい AI に戻す）。ログは data/nightly.log
node scripts/e2e-day.mjs 1日目  # 通しの試し（DB_PATH=data/e2e.sqlite で起動したチャットに架空の1日を流す）
# 手元の AI（チャット用）: ~/ai/llama.cpp/llama-server.exe -m ~/ai/llm_models/qwen35_9b/Qwen3.5-9B-Q4_K_M.gguf -ngl 99 -c 8192 --host 127.0.0.1 --port 8091
# 外につなぐ（試し）: ~/ai/tools/cloudflared/cloudflared.exe tunnel --url http://127.0.0.1:8792   ← 使い終わったら必ず止める
```

## ファイル構成

- `src/config.ts` ポート・場所・お店の名前・回数の制限の真値
- `src/chat-server.ts` お客さん向け（ページと `/api/chat`）。`src/admin-server.ts` 管理画面（127.0.0.1 だけ）
- `src/rules.ts` AI への決まり・アレルギーなど答えない質問・「資料に無い」の見分け
- `src/review.ts` 夜の見直し。`src/cli-review.ts` がそれを1回流す
- `src/db.ts` 記録（questions・faq・blocked_words・reviews）
- `資料/` お店の資料（AI が読む）。`public/` チャットのページ。`admin/` 管理画面
- `data/` 記録と log（git に入れない）

## 重要なルール

- **管理画面・回数の制限・資料に触るコードを変えたら security-reviewer を必ず通す**（管理画面・お客さんの入力を扱う）
- **管理画面はトンネルに載せない。** 外に出すのは 8792 番（チャット）だけ。管理画面は Host と Origin をこのパソコンの中に限っている（`isFromAdminPage`）
- **アレルギーなど、間違えると体に関わる質問は AI に答えさせない**（`needsFixedReply`）。網は完ぺきではないので、記録を読んで言葉を足す
- **夜の AI がお客さんへの答えを勝手に資料へ足さない。** 資料に入るのは管理画面で人が答えたものだけ
- 試しの流し（負荷など）は `ALLOW_LOAD_TEST=1` で起動し、`X-Load-Test: 1` を付けて記録で見分ける。**トンネル経由では効かない・回数の制限も外れない**（2026-11-30 security-reviewer の指摘で直した）。本物のお客さんの声・個人情報で試さない（架空の喫茶しろねこで試す）
- お客さんの文は信用しない。管理画面の「よくある質問」の欄にお客さんの文を最初から入れない（中に AI への指示を書かれることがある）。夜の AI にはお客さんの文を JSON で渡す
- 記録は電話番号・メールを伏せて保存し、90日で消す（`CONFIG.keepDays`）
- **資料の `CONFIG.publicSections` の節は、ご案内のページ（/qa.html）にそのまま出て、Google にも読まれる。** AI にだけ伝えたいことは別の節か `###` の下に書く。アレルギーの行はページでも中身を出さない
- ⚠️ 防げていないこと（security-reviewer 4回目・2026-11-30）: 字を1つずつ変えた大量の送り込みで、夜の見直しの300件を埋められる（同じ文のまとめは完全一致と空白・記号の違いだけ）。1人の割合の上限は入れていない。本番では Cloudflare 側の回数の制限（WAF）も使う
- アレルギーの網は言葉で見るので完ぺきではない。新しいすり抜けを見つけたら `src/rules.ts` に足し、`src/security.test.ts` に言い方を足す
- 公開の URL（トンネル）は試しの間だけ開け、終わったら閉じる（開けている間は誰でもこのパソコンの AI を使える）
