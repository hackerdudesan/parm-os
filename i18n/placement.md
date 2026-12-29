# 言語パック・初期アプリ組のサーバ配置手順（ToDo 599-13）

言語別ディレクトリ `https://tatsushi.com/parmos/apps/<locale>/` へ、
マニフェスト・言語パック・その言語の初期アプリ組を置く手順。
配置そのものはサーバ管理者（ユーザー）の作業で、ねいろは配置物の
生成と、配置後の実URL検証までを担当する。

## 現在の状態（2026-12-26 19:54 JST、開発VMから実測）

- ルート `https://tatsushi.com/parmos/apps/` の初期アプリ7本は配置済み。
  コードが取得する名前そのままで確認した結果（HEAD、ステータスと
  Content-Length）:
  - `Date2.prc` 200 / 113869、`Memo2.prc` 200 / 30121、
    `ToDo2.prc` 200 / 32892、`Address2.prc` 200 / 61291、
    `Snakey.prc` 200 / 7757、`AmidaDeGoColor.prc` 200 / 99102、
    `JDocReaderJ.prc` 200 / 24783。サイズはカタログと一致。
  - 小文字の `date2.prc` / `memo2.prc` / `todo2.prc` /
    `address2.prc` はいずれも **404**（サーバは大文字小文字を区別する）。
    国際化ブランチ（正式版384起点）のカタログはまだ小文字名のため、
    このブランチのビルドでは英・日モードのPIMダウンロードが404になる。
    本体側ToDo 610の修正（大文字名化）はmain側で済んでおり、
    main追随（599-16）で取り込まれる。ドイツ語組の名前は最初から
    大文字始まりで生成しているため、この問題はない。
- ドイツ語組 `deDE/` は未配置。`manifest.json`、`de.pack.json`、
  初期アプリ7本の計9URLすべて **404**（実測）。
- 応答に `Access-Control-Allow-Origin` は無い（Origin付きリクエストでも
  返らないことを確認）。影響は下記「CORS」参照。

## 配置物（deDE、packVersion 1）

生成元は `i18n/out/deDE/`（gitignore済み、リポジトリには入らない）。
再生成は次の順:

```sh
node tools/i18n-translate.js pack --lang de --locale deDE \
    --pack-version 1 --out i18n/out/deDE/de.pack.json
node tools/i18n-prc.js generate --locale deDE
node tools/i18n-manifest.js build --locale deDE
node tools/i18n-manifest.js verify --locale deDE
```

`build` はマニフェスト（`manifest.json`）を生成し、配置一覧を出す。
type/creator/表示名は実PRCのヘッダとtAINから取る（推測値にしない。
推測だとインストールがpendingのままになる。599-12で確認）。
`verify` は配置ディレクトリとマニフェストの一致（サイズ・SHA-256・
identity、余分なファイルが無いこと）を検査する。

配置する9ファイル（名前の大文字小文字まで正確に）:

| file | role | 表示名 | type/creator | size |
|---|---|---|---|---|
| manifest.json | manifest | - | - | （ファイル参照） |
| de.pack.json | pack | - | - | 21502 |
| Address2.prc | initialApp | Adresse2 | appl/addr | 61612 |
| Date2.prc | initialApp | Kalender2 | appl/date | 114418 |
| ToDo2.prc | initialApp | Aufgaben2 | appl/todo | 33347 |
| Memo2.prc | initialApp | Merkzettel2 | appl/memo | 30370 |
| Preferences.prc | initialApp | Prefs | appl/pref | 6879 |
| Launcher.prc | initialApp | Launcher | appl/NLCH | 6521 |
| System.prc | initialApp | System | rsrc/psys | 3845 |

SHA-256と配置先URLを含む完全な一覧は
`node tools/i18n-manifest.js list --locale deDE` で出す
（生成のたびに値が変わるため、ここには固定しない）。

## 配置手順（ユーザー作業）

1. サーバの `parmos/apps/` 配下に `deDE` ディレクトリを作る
   （ディレクトリ名も大文字小文字まで正確に）。
2. 上記9ファイルをバイナリモードでそのまま置く。ファイル名を
   小文字化するFTPクライアント設定に注意（ToDo 610の再発防止）。
3. 置き終わったら、ねいろへ知らせる。ねいろが実URL検証を行う。

## 配置後の実URL検証（ねいろ作業）

```sh
node tools/i18n-manifest.js verify-urls --locale deDE
```

ページが実際に取得する9URLそのまま（大文字小文字保持）をGETし、
ステータス200、受信バイト数、SHA-256がマニフェストと一致すること、
配置済み `manifest.json` のlocale/packVersionが一致することを確認する。
似た名前・違う大文字小文字での確認は検証にならない（ToDo 610）。
あわせて `Access-Control-Allow-Origin` の有無を報告する。

検証が通ったら、スマホでDeutsch選択→パック取得→初期アプリ取得まで
通ることの確認をユーザーへ依頼する（開発VMのヘッドレスでは
実ダウンロード経路とスマホ表示は確認できない）。

## CORS

- `https://tatsushi.com/parmos/` のページから
  `https://tatsushi.com/parmos/apps/...` を取得するのは同一オリジンで、
  CORSは不要。現行配置のままで動く。
- GitHub Pages（`hackerdudesan.github.io/parm-os/`）のページ、
  ダウンロードしたHTMLファイル（`file://`）、Space内表示からは
  クロスオリジンになるため、`Access-Control-Allow-Origin` が無いと
  取得できない（既知事項。現行は手動ダウンロード＋インストール案内）。
- 対応する場合は、`parmos/apps/` 配下にだけ
  `Access-Control-Allow-Origin: *` を返すサーバ設定
  （Apacheなら当該ディレクトリの `.htaccess` に
  `Header set Access-Control-Allow-Origin "*"`）を足す。
  公開ファイルのみで、認証情報は含まないため `*` で問題ない。
  設定するかどうかはユーザーの判断。設定後は上記検証で
  ヘッダの有無を確認する。
- あわせて `manifest.json` には `Cache-Control: no-cache` を推奨する。
  言語選択のたびにマニフェストを取得して版を確認する設計のため、
  ブラウザのHTTPキャッシュが古いマニフェストを返すと新版パックに
  気づけない。パック本体とPRCはハッシュ検証付きなのでキャッシュ可。

## 英・日組との関係

- 英語・日本語パックはHTML同梱だが、初期アプリ組は他言語と
  同じく言語別ディレクトリから取得する（ToDo 599-28）。
  `enUS/` / `jaJP/` も配置が必要で、未配置だと英・日への
  言語変更時にその言語のLauncher／Preferences／Systemが
  案内されず、前言語のものが残る。enUS組は
  `node tools/i18n-stage-enus.js` で生成する（bundleApp原典＋
  Unicode形式の英語パック）。
- ドイツ語モードでは、PIM 4本がドイツ語組に差し替わり、
  Preferences／Launcher／Systemが追加で案内される。
  Snakey／Amida de Go／J-DOCはルート配置の現行版のまま
  （ドイツ語化の対象外）。
- 言語を英・日に戻すと、その言語の組（PIM 4本＋
  Preferences／Launcher／System）が案内される。
  PIMのデータベースは言語切替で触らない（599-6）。
  サーバに届かない場合、英語は同梱のLauncher／Preferencesを
  案内し、日本語は再インストール案内を開き直したときに
  マニフェスト取得を再試行する。

## 言語一覧ファイル languages.json（ToDo 599-25）

配置した言語は、ベースディレクトリ直下の `languages.json`
（`https://tatsushi.com/parmos/apps/languages.json`）にも列挙する。
初回言語選択とPrefsの言語リストは、同梱・取得済み・この一覧に
ある言語だけを表示する。一覧が無い／取得できない場合は同梱と
取得済みのみ表示される仕様のため、言語別ディレクトリを置いたら
必ず一覧も更新すること。生成:

```sh
node tools/i18n-manifest.js index --locales deDE,frFR,itIT,esES \
    --out languages.json
```
