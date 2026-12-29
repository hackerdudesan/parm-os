# Parm OS 開発者向けドキュメント

この文書は、Parm OS の互換性の考え方、ビルド方法、テストの
回し方をまとめたものです。利用者向けの説明は
[README.md](README.md)、ライセンスは [LICENSE](LICENSE) と
[NOTICE](NOTICE) を参照してください。

## 互換性の考え方

Parm OS は Palm IIIc 相当（Palm OS 3.5、MC68EZ328 級、
160×160 カラー）をソフトウェアレベルで再現する環境です。
CPU は命令セットレベルの 68000 エミュレーションであり、
周辺機器やタイミングの再現ではありません。Palm OS の ROM は
使いません。OS のサービスはトラップハンドラとして実装されて
います。

既知の割り切りとして、次は対応しません。

- IrDA、Bluetooth などのハードウェア機能
- Graffiti / Graffiti 2 の手書き認識
- 共有ライブラリ（`SysLibLoad` / `SysLibFind` は
  ライブラリなしとして応答します）
- マルチタスク（単一タスクで動作します。タスク系トラップは
  アプリがエラーと判定しない仮の成功値を返します。
  `SysTaskDelay` のみ実際に待ちます）

互換性は、参照エミュレータ（オリジナル ROM）との画面比較と、
ランダム入力による長時間テストで詰めています（後述の
比較テスト、モンキーテスト）。画面が違っても、OS の実装の
違いやフォントの違いによるものがあり、単純には判断
できません。ゲームではアニメーションのため全然違う画面に
なることもあります。

アプリごとの特別扱いはしません。不具合は OS 側の一般経路で
直し、アプリのバイナリにはパッチを当てません。

## リポジトリ構成

主なファイルは次のとおりです。

- `parmos.js` — OS 層（トラップハンドラ、UI、データベース等）
- `cpu68k.js` — 68000 CPU エミュレーション（JS版コア）
- `cpu68k.c` / `cpu68k-wasm.js` / `cpu68k-wasm-bytes.js` —
  WebAssembly版CPUコア（Cソース、JSラッパー、base64埋め込み
  生成物）。JS版と切り替え可能で、意味論はJS版に一致させる
- `prcloader.js` — .prc / .pdb の読み込み
- `template.html` — ページの雛形。ビルドで各スクリプトと
  同梱アプリを埋め込み、単一の `index.html` になります
- `bundleApp/` — ビルドに同梱されるアプリ。ビルド時に
  ディレクトリを走査して取り込まれます
- `fonts/` — フォントの正本（BDF テキスト）
- `tools/` — ビルド補助、公開用ツリー生成、比較ハーネス等
- `test/` — テスト群
- `testapp/` — テスト用フィクスチャと、その生成材料

同梱される .prc は Launcher、Preferences（Prefs）、
DA Launcher、acWord Count、System.prc（OS 資源）の 5 本です。

初期アプリ 7 本（Address2 / Date2 / Memo2 / ToDo2、
Amida de Go、J-DOC Reader、Snakey）はリポジトリに
含まれません。起動時に
<https://tatsushi.com/parmos/apps/> からダウンロードして
インストールする方式で、ビルドはダウンロード一覧
（名前・サイズ・Type・Creator 等のメタデータ）を
`tools/remote-apps.json` から生成します。そのため、
初期アプリの実ファイルが無くてもビルドできます。

System（OS資源）を修正・ビルドするためのツール群及びソースはまだ本レポジトリに含まれていません。

### 初期アプリの配布依存

取得先は絶対 URL
`https://tatsushi.com/parmos/apps/` で、Parm OS の HTML を
どこに置いても取得先は変わりません。配置一覧は次のとおりで、
正本はカタログ `tools/remote-apps.json` です。

| 配置名 | サイズ（バイト） | 表示名 |
| --- | --- | --- |
| `Date2.prc` | 113,869 | Date2 |
| `Memo2.prc` | 30,121 | Memo2 |
| `ToDo2.prc` | 32,892 | ToDo2 |
| `Address2.prc` | 61,291 | Address2 |
| `Snakey.prc` | 7,757 | Snakey |
| `AmidaDeGoColor.prc` | 99,102 | AmidaDeGo |
| `JDocReaderJ.prc` | 24,783 | J-DOC |

配置名は大文字・小文字までカタログの `file` と一致させて
ください。配置先サーバは大文字・小文字を区別するため、
小文字名で置くと取得は 404 になります。配置・更新のたびに、
コードが実際に取得する文字列そのままの URL
（例: `https://tatsushi.com/parmos/apps/Date2.prc`）へ
HEAD または GET を行い、ステータス 200 と
Content-Length がカタログの `size` と一致することを
7 本すべてで確認し、結果を記録してください。似た名前や
大文字・小文字の違う URL での確認は確認になりません。
この実 URL 検証は公開直前の最終確認でも行います。

CORS の制約により、公開ページ
（<https://tatsushi.com/parmos/>）以外で開いた HTML からは
初期アプリを取得できない場合があります。その場合は
README の案内のとおり
<https://tatsushi.com/parmos/apps.zip> をダウンロードし、
必要なアプリを ⋯ メニューから手動でインストールします。
取得に失敗したアプリは理由が表示され、再試行できます。

初期アプリを差し替えた場合は、実ファイルを `bundleApp/` に
置いた状態で次を実行してカタログを更新し、上記の手順で
再配置と実 URL 検証を行ってください。

```sh
node tools/update-remote-apps-manifest.js
```

フォークして取得先を自分のサーバへ差し替える場合は、
次の箇所を変更してください。

- `template.html` の `REMOTE_APPS_BASE`
  （`var REMOTE_APPS_BASE = 'https://tatsushi.com/parmos/apps/';`）
  が実際に取得する唯一の定義です。末尾の `/` を含めて
  差し替え、配置名はカタログの `file` と一致させてください。
- `tools/remote-apps.json` の `comment` と
  `tools/update-remote-apps-manifest.js`、
  `tools/bundle-apps.js` のコメントにも取得先 URL が
  書かれています。動作には影響しませんが、混乱を避けるため
  あわせて書き換えてください。
- テスト `test/todo495-remote-apps-test.js` と
  `test/todo610-remote-download-names-test.js` は取得先 URL と
  配置名を固定して検証しています。差し替えた場合は期待値も
  更新してください。

なお、取得先を設定ファイルやビルド時パラメータで切り替え
られるようにする変更は、現時点では入っていません
（提案として未実施）。

## ビルド方法

必要なものは Node.js です。外部パッケージへの依存は
ありません（`package.json` はありません）。
<TODO: 対応する Node.js の版の下限を確定する。開発環境は
Node.js 24 系で確認しています。>

```sh
node build.js
```

単一ファイルの `index.html` が生成されます。あわせて、
英字フォント（`fonts/` の BDF から `parmfont.js`）と
Prefs アプリ（版表示とビルド日時の刻印）が再生成されます。
そのため、ビルドのたびに Prefs の Version 表示の
ビルド日時が変わり、生成物はビルドごとにバイト単位では
一致しません。版番号そのものは `version.json` で管理します。

`index.html` と `parmfont.js` は生成物であり、
Git 管理外です。

### WebAssembly版CPUコア

CPUコアにはJS版（`cpu68k.js`）とWebAssembly版
（`cpu68k.c` を clang でコンパイルしたもの）があり、
出入り口をそろえて切り替えられます。既定はwasm版で、
JS版は明示オプションのときだけ使います。URL に
`?cpu=js` を付けるか、localStorage の `parmos.cpu` に
`js` を設定してください（`?cpu=wasm` / `parmos.cpu` の
`wasm` でwasm版を明示指定もできます）。ページ起動時に
非同期コンパイルし、使えない環境ではログを出してJS版へ
落ちます。
Nodeテストも既定はwasm版で、環境変数 `PARM_CPU=js` で
既存テストをJS版で回せます。

```sh
# cpu68k.c を変えたら生成物を再生成して一緒にコミットする
node tools/build-wasm-cpu.js
# 生成物が現行ソースと一致するか確認する
node tools/build-wasm-cpu.js --check
# 同等性テスト（両版を同じ入力で突き合わせる）
node test/todo630-wasm-cpu-test.js
# デグレードテストをJS版で回す（指定なしはwasm版）
PARM_CPU=js bash test/run-regression.sh
```

生成物 `cpu68k-wasm-bytes.js` はリポジトリに含めるため、
通常の `node build.js` に clang は不要です（clangがある
環境ではビルド時に生成物の鮮度を確認します）。Cソースと
生成物はどちらも公開用ツリーに含めます。JS版コアへ修正が
入ったら wasm版にも同じ修正を入れ、同等性テストで
突き合わせてください。

## 公開用ツリー

公開用ツリーは、許可リスト方式の分類規則
`tools/public-tree-rules.json` に従って生成します。
追跡ファイルは収録／除外／要判断のいずれかに分類され、
未分類のファイルがあると生成も検査も失敗します。
新しいファイルを追加したら、規則への分類も追加して
ください。

```sh
# 生成（生成先は空でなければなりません。履歴は持ち込みません）
node tools/make-public-tree.js --out <生成先ディレクトリ>

# 漏れ検査（同梱 5 本以外の .prc、.pdb、ROM、画面画像、
# 初期アプリの実ファイル、除外・要判断・未分類の混入、
# 個人情報・内部参照の混入を検出して失敗します）
node tools/make-public-tree.js --check <生成先ディレクトリ>
```

生成したツリーでは、そのまま `node build.js` で
クリーンビルドできます。初期アプリの実ファイルが無くても
ダウンロード一覧はカタログから生成されます。

## テスト

テストは Node.js で実行します。個別のテストは
`node test/<テストファイル>` で実行できます。

### デグレードテスト

回帰確認のテストスイートです。ランナーは進捗をログファイルに
追記しながら実行し、最後にスイープテストも回します。
ログの場所は環境変数 `REG_LOG` で指定できます。

```sh
bash test/run-regression.sh
```

一部のテストだけを回す場合は、環境変数で対象を絞れます。

```sh
REG_FILES="test/todo97-4-public-tree-test.js" REG_SKIP_SWEEP=1 \
  bash test/run-regression.sh
```

### スイープテスト

互換性確認用の 52 アプリ互換スイープです。
`test/apps52-sweep.js` が本体で、デグレードテストの
ランナーからも実行されます。対象アプリはリポジトリに
含まれないため、アプリが無い環境では実行できません
（後述の SKIP の扱いを参照）。

### 比較テスト

全アプリを参照エミュレータ（CloudpilotEmu、オリジナル ROM）と
Parm OS の両方で起動し、起動画面を並べて比べるテストです。
ハーネスは `tools/compare/` にあります。セットアップと
使い方は `tools/compare/README.md` を参照してください。

注意: 参照側に使う npm パッケージ cloudpilot-emu-embedded は
GPL-3.0 です。開発ツールとしてのみ使い、Parm OS の出荷物
（`index.html`）には混ぜません。ROM イメージは利用者自身の
ファイルを使います（リポジトリには含まれません）。

### モンキーテスト

ランダム入力を合計 1,000,000 回送る長時間テストです。
ドライバは `test/monkey-multi-app.js` ほか `test/monkey-*.js`
にあります。エラーはアプリ別に集計し、重要順に修正して
再実行します。対象アプリはリポジトリに含まれないため、
アプリを用意した環境でのみ実行できます。

### 第三者アプリ不足時の SKIP

テストに使った第三者アプリはリポジトリに含めず、
[TEST-APPS.md](TEST-APPS.md) に一覧を示します。入手すれば
同じテストに使えます。

第三者アプリのフィクスチャが必要なテストは、ファイルが
無い場合に失敗ではなく SKIP になります
（`test/fixture-guard.js`、終了コード 77）。
フィクスチャは `testapp/` 配下にローカルで置きます
（Git 管理外です）。

実データ由来のローカル専用素材（ストレージ Export 等）を
使うテストは `test/local-specimen.js` 経由で素材を探し、
無ければ SKIP します。素材の場所は環境変数
`PARMOS_SPECIMEN_EXPORT`、`PARMOS_USER_EXPORT`、
`PARMOS_REPLACEMENT_PIM` で明示できます。個人のファイル名や
絶対パスをテストコードに埋め込まないでください。

## 公開の方式

GitHub リポジトリはソース公開のみで、GitHub Pages では
配信しません。すぐに試したい場合は公開ページ
<https://tatsushi.com/parmos/> へリンクしてください
（README にもリンクがあります）。現行 URL と初期アプリの
取得先を同じ場所に保つことで、CORS の問題を増やさない
ための決定です。生成物 `index.html` をリポジトリに入れる
ことも、GitHub Actions でビルドして配信することも
しません。

## 公開後の更新手順

正式版が確定するたびに、次の手順で公開リポジトリを更新します。

1. 空の生成先へ公開用ツリーを生成します
   （`node tools/make-public-tree.js --out <生成先>`）。
   内部リポジトリの履歴は持ち込みません。
2. 漏れ検査を実行し、クリーンであることを確認します
   （`node tools/make-public-tree.js --check <生成先>`）。
3. 生成ツリーで `node build.js` のクリーンビルド確認を行います。
4. 初期アプリ 7 本の実 URL 検証を行います。配置名は
   大文字・小文字まで含め、コードが実際に取得する文字列
   そのままの URL で確認し、ステータスとサイズがカタログと
   一致することを記録します（「初期アプリの配布依存」参照）。
5. [TEST-APPS.md](TEST-APPS.md) へその版のテスト結果を追記し、
   前回正式版からの変更点文書と対応付けます。
6. 公開リポジトリへ反映します。開発環境から GitHub へ
   直接 push できない場合は、git bundle を手元の PC へ渡して
   push するか、HTTPS トークンを使います。bundle は
   `node tools/make-public-bundle.js --ref <正式版コミット>
   --out <bundle>` で作ります。このツールは指定コミットの
   クリーンな複製から公開ツリー生成・漏れ検査・クリーン
   ビルド・bundle 作成までを行います。作業ツリーから直接
   作ると、未コミットの候補変更が混入してコミット名と
   中身がずれるため、作業ツリーからは作りません。

未確認の項目を合格として扱わないでください。確認できて
いないものは未確認と明記します。

## Issue の受付

不具合報告と翻訳の誤り報告は GitHub Issue で受け付けます。
テンプレートは `.github/ISSUE_TEMPLATE/` にあります。

- 不具合報告: Prefs の版表示、ブラウザと OS、アプリ名、
  再現手順、期待する動作と実際の動作、画面（スクリーン
  ショット）を含めてください。
- 誤訳報告: 言語、画面・場所、現在の表記、修正案を
  含めてください。翻訳は LLM によるもので、誤訳の修正は
  Issue で受け付けます。

対応は Best Effort（ベストエフォート）です。個人プロジェクト
のため、対応時期や対応自体を保証しません。