#!/usr/bin/env bash
# 完了検査。exit 0 以外は完了ではない（~/.claude/docs/完了検査の作り方.md）
cd "$(dirname "$0")/.." || exit 1
fail=0
ok() { echo "  PASS  $1"; }
ng() { echo "  FAIL  $1"; [ -n "$2" ] && echo "$2" | sed 's/^/          /'; fail=1; }

if npx tsc -p tsconfig.json >/tmp/shop-ai-chat-tsc.txt 2>&1; then ok "型チェック"; else ng "型チェック" "$(head -20 /tmp/shop-ai-chat-tsc.txt)"; fi
if npm test >/tmp/shop-ai-chat-test.txt 2>&1; then ok "テスト"; else ng "テスト" "$(grep -E '✖|fail' /tmp/shop-ai-chat-test.txt | head -20)"; fi

tracked=$(git ls-files | grep -E '(^|/)(\.env|_sozai/|data/)|\.sqlite|\.(key|pem)$' || true)
if [ -z "$tracked" ]; then ok "秘密・記録のファイルを git に入れていない"; else ng "秘密・記録のファイルを git に入れていない" "$tracked"; fi

long=$(git ls-files 'src/*.ts' 'public/*.html' 'admin/*.html' | while read -r f; do n=$(wc -l < "$f"); [ "$n" -gt 800 ] && echo "$f $n行"; done)
if [ -z "$long" ]; then ok "800行を超えるファイルが無い"; else ng "800行を超えるファイルが無い" "$long"; fi

# 管理画面は 127.0.0.1 でだけ待ち受ける（0.0.0.0 や指定なしで外に出さない）
if grep -qE "createAdminHandler.*\)\)\s*$" src/main.ts && grep -A1 "createAdminHandler" src/main.ts | grep -q "'127.0.0.1'"; then ok "管理画面は 127.0.0.1 だけ"; else ng "管理画面は 127.0.0.1 だけ" "src/main.ts の管理画面の listen を見る"; fi

if [ "$fail" -eq 0 ]; then echo "== 全項目 PASS =="; exit 0; else echo "== FAIL あり。完了ではない =="; exit 1; fi
