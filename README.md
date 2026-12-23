# Personal Web Proxy v2 (Cloudflare Pages)

これはCloudflare Pages Functionsを使った個人用のブラウザ型HTTP/HTTPSプロキシです。HTMLのリンクや画像・スクリプト等の参照先をプロキシURLへ書き換え、画像/CSS/JS/フォント等を中継します。

## 対応範囲
- HTMLページの表示（リンク・画像・script・iframe・form等のURLを書き換え）
- 画像、CSS、JavaScript、フォント、音声・動画などのリソースをストリーミング中継
- CSS内の `url()` / `@import` をプロキシ経由に書き換え
- iPhone / PCのブラウザUI
- トークンログイン、HttpOnly/Secure/SameSiteセッションCookie
- HTTP/HTTPS、80/443ポート、リダイレクト先の検査

## 制限事項（重要）
これは本格的なVPNや透過型プロキシではありません。上流サイトのCookieを転送・保存しないため、多くのログイン必須サイト、認証フロー、カート等は動作しません。JavaScriptが実行時に組み立てる絶対URL、CORS依存API、WebSocket、Service Worker、複雑なSPA、動画DRM、サイト側のボット対策等も完全には対応できません。YouTube等の巨大サイトの完全再生・完全表示は保証しません。
任意の外部URLへ接続するため、アクセストークンを強固に管理し、第三者に共有しないでください。サイト利用規約・著作権・アクセス制限を守ってください。

## デプロイ
1. ZIPを展開し、フォルダの中身をGitHubリポジトリのルートにアップロード。
2. Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git。
3. Framework preset: `None`、Build command: 空欄、Build output directory: `public`。
4. Settings → Variables and Secrets に `PROXY_TOKEN` をSecretとして設定。十分に長いランダム文字列を使う。
5. 保存して再デプロイ。
6. `https://<project>.pages.dev/` を開き、トークンでログインしてURLを入力。

トークン生成:
```sh
openssl rand -hex 32
```

## ファイル構成
- `public/index.html`
- `functions/api/session.js`
- `functions/p/[[path]].js`

## 無料枠
Pages FunctionsのリクエストはWorkers Freeの制限に計上されます。無料枠、CPU制限、サブリクエスト等は変更されるため、最新のCloudflare公式制限を確認してください。
