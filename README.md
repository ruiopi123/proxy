# Cloudflare Pages Personal Web Reader Proxy

個人用の「テキスト閲覧型」Webプロキシです。Pages Functionsで許可済みHTTPSホストのHTML / text本文を取得し、HTMLはJavaScript等を実行しないプレーンテキストにして返します。

## 重要な仕様

- iPhone / PCのブラウザで利用可能
- Cloudflare Pages + Pages Functions
- 認証: `PROXY_TOKEN`（Bearerトークン）
- 接続先: `ALLOWED_HOSTS` に完全一致したホスト名のみ
- HTTPSのみ、リダイレクト先も毎回許可リストを検査
- 取得上限: 1リクエスト1MB、リダイレクト最大4回
- HTML / text/plainのみ。画像、動画、ログイン、JavaScript実行、複雑なSPAの完全表示には非対応
- トークンはUI上で保存しない

この構成は任意URLを無制限に閲覧する匿名プロキシではありません。自分が利用権限を持つサイトだけを許可リストに登録してください。

## デプロイ手順

1. このフォルダの内容をGitHubの新しいリポジトリにpushします。
2. Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git でリポジトリを接続します。
3. Framework presetは `None`、Build commandは空欄、Build output directoryは `public` にします。
4. Pagesプロジェクトの Settings → Variables and Secrets で次を設定します。
   - `PROXY_TOKEN`: 十分に長いランダムな秘密文字列。Secretとして登録。
   - `ALLOWED_HOSTS`: `example.com,www.example.com` のようなカンマ区切りのホスト名。ポートやパス、ワイルドカードは書かず、必要なホストだけ登録。
5. 内Deploy後、`https://<project>.pages.dev/` を開き、トークンと許可済みURLを入力します。

## トークン生成例

macOS / Linux:
```sh
openssl rand -hex 32
```

PowerShell:
```powershell
[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLower()
```

## ローカル開発

```sh
npm install -D wrangler
npx wrangler pages dev public --compatibility-date=2026-12-24
```

ローカルで環境変数を設定する場合は、Wranglerのローカル用Secret設定を使ってください。実際のSecretをGitへコミットしないでください。

## 無料枠について

Pages Functionsの呼び出しはWorkers Freeの利用枠に計上されます。無料枠・CPU時間・日次リクエスト上限は変更されることがあるため、デプロイ前にCloudflare公式の料金・制限ページを確認してください。通信先サイトの規約やアクセス制限も遵守してください。
