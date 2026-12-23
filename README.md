# Personal Web Proxy — Cloudflare Workers

これは **Pages FunctionsではなくCloudflare Workers用** のプロジェクトです。`src/index.js` がWorkerの実行コード、`public/` が画面です。

## GitHubで使っている既存リポジトリに反映

ZIPを展開し、既存リポジトリの内容をこのZIPの内容で置き換えてコミットしてください。GitHub連携済みのWorkers Buildsがこのリポジトリをデプロイする構成を想定しています。

## Workers Buildsの設定

Cloudflare Dashboard → Workers & Pages → 対象Worker → Settings / Builds で次を確認します。

- Build command: `npm install`
- Deploy command: `npx wrangler deploy`
- Root directory: `/`（リポジトリ直下に `wrangler.jsonc` がある場合）

初回はBuild commandを `npm install`、Deploy commandを `npx wrangler deploy` にしてください。リポジトリ直下に `wrangler.jsonc` と `src/` と `public/` が必要です。

## PROXY_TOKEN Secret

Cloudflare Dashboard → 対象Worker → Settings → Variables and Secrets で、Secret `PROXY_TOKEN` を追加してください。64桁程度のランダムな英数字を推奨します。値をGitHubへコミットしないでください。

ローカル開発時だけ `.dev.vars` に設定します（このファイルはGitに追加しないでください）。

## 使い方

デプロイ後の `https://<worker-name>.<account>.workers.dev/` を開き、設定したトークンでログインします。URL欄にサイトを入力して開きます。

## 対応範囲と制限

- HTMLページ内の一般的なリンク、画像、CSS、スクリプト、iframe、音声・動画ソースなどのURLを書き換えて中継します。
- CSSの `url()` と `@import` も書き換えます。
- GET/HEADを中心に動作します。POSTフォーム送信は安全のため無効化しています。
- 複雑なSPA、独自API/CORS、WebSocket、Service Worker、サイトログイン、DRM、動画サイトなどは動かないことがあります。
- これは個人利用向けの簡易プロキシです。任意URLを取得する機能を持つため、トークンを第三者に共有しないでください。IP直指定やlocalhost等を拒否しますが、DNS解決先まで検査する完全なSSRF対策ではありません。公開運用や機密情報の中継には使わないでください。

## 技術メモ

Worker Static AssetsとWorkerコードを同じWorkerに含める構成です。`run_worker_first` で `/api/*` と `/p*` をWorkerへルーティングします。
