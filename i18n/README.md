# Parm OS i18n カタログ（ToDo 599-2〜599-15）

文字列棚卸しとカタログ形式。599-3でコードのID参照化と英・日同梱パックを実装した。599-4でロケール定義形式とドイツ語（deDE）のSDK実在値を入れた。599-5で言語パック形式・マニフェスト・取得と保存を実装した。599-6で初回言語選択と切替、初期アプリ取得を実装した。599-7でホスト側UIの言語追従の漏れを塞いだ。599-8でLatin-1拡張字形と符号化経路を通した。599-9でドイツ語キーボード配列を入れた。599-10で層B（初期アプリPRC）の抽出・翻訳表・事前生成ツールを入れた。599-11で翻訳パイプライン（用語集・制約付き依頼・自動検証・版記録）を入れた。

## 599-7: ホスト側UIの言語追従

- ホスト側の全表示経路を棚卸しした。静的HTMLはHOME／MENU／CMD（筐体表記）以外すべて `data-i18n` 経由で、動的文も原則 `parmT` 経由だった。漏れは次の4種で、いずれも修正した。
  1. **開いたままの動的メッセージが旧言語で残る**：確認ダイアログ、初期アプリ取得失敗、言語選択の案内・失敗、バックアップ結果、コピー結果、ステータスパネルの単発メッセージ、起動失敗。描画関数を登録するライブメッセージ方式（`setLiveMsg`）にし、`applyHostI18n` で再描画する。言語選択の注記は `data-i18n` の静的流し込みに上書きされる問題もこれで解消。
  2. **エラーログ本文が日本語固定**：599-2時点では「エラーログ本文は当面翻訳しない」としていたが、仕様決定6（エラー表示も追従）に合わせて方針を変えた。記録側はカタログテンプレート `{id, params}` で保存し、表示時に現在言語で描画する（`os.errorLog.*` は層Aだがホスト表示のためUnicode、`os.loader.*` と同じ例外）。旧形式の文字列詳細はそのまま表示。`errthrow` 種別のラベル欠落も追加。保存・復元（`importErrorLog`）もテンプレートを通す。
  3. **ダウンロードしたパックが到着後に反映されない**：Prefs変更時は表示言語が先に切り替わり、パック取得完了後に再適用していなかった。取得成功時に `parmI18nSetLang`＋`applyHostI18n` を再実行する。
  4. **連結断片の日本語固定**：取得失敗一覧の括弧・区切り、SHA-256不一致とパック保存不可の理由文をカタログ化。保存エラー（容量不足等）は発生時描画をやめ、テンプレート保持に変更。
- ドイツ語文字列は599-12のため、ドイツ語モードのホスト側は英語フォールバック（ダウンロードパックに含まれる文字列だけがドイツ語になる）。
- 専用テストは `test/todo599-7-host-i18n-test.js`（カタログ検査、全静的ラベルの英・日照合、開いたダイアログ／失敗メッセージの追従、エラーログ詳細の再描画、ドイツ語フォールバック）。

## 599-6: 初回言語選択と切替、初期アプリ取得

- 初回起動（保存済み言語設定・データ・初期アプリ状態のいずれも無い場合）のみ、言語選択ダイアログを初期アプリ案内より先に表示する。各言語は自称表記（English／日本語／Deutsch）。既存利用者には表示しない。ハードリセット後は再び表示される。
- 選択すると、英・日は同梱パックのまま、他言語は `ensurePack` でパックを取得・検証・登録してから言語設定を保存し、その言語の初期アプリ組の案内へ進む。マニフェストの初期アプリは大文字小文字まで正確な名前で取得し、SHA-256検証を通してからインストールする（既存の604経路）。
- 取得失敗時は選択画面に留まり、理由を表示して再試行できる。言語設定は保存されず、別の言語を選ぶこともできるため、起動不能にはならない。
- Prefs言語パネルにGermanを露出（当時 `testapp/prefs.asm` FWDLANG/REVLANG。599-25でOS側リスト参照へ移行し焼き込みは廃止）。言語変更時はパック取得と初期アプリ再インストール案内を行い、取得失敗時は再試行／現在の言語へ戻す選択を出す。
- 反映タイミング：表示言語（OS・ホスト側）は選択・変更の即時。初期アプリはダウンロード完了後に置き換わる（実行中アプリは再起動しない）。PIMデータベースは触らない。
- ドイツ語文字列は599-12、サーバ実配置は599-13。現時点ではドイツ語パック未配置のため、実サーバでは取得失敗→再試行画面になる（モックでは成功経路を確認済み）。
- 専用テストは `test/todo599-6-langselect-test.js`。

## 599-5: 言語パック形式・マニフェスト・取得と保存

実装は `i18n/langpack.js`（ページへ同梱、Nodeテストからも直接読める）。サーバ配置の実体は599-13、初回選択画面は599-6。

### パック形式 `parmos-i18n-pack/1`（1ロケール1ファイル、JSON・UTF-8）

- `format`／`locale`（例 `deDE`）／`lang`（例 `de`、parmTのキー）／`packVersion`（整数、改版ごとに上げる）
- `parmOs`: `{minInternal, maxInternal}` 対応するParm OS internal範囲。`null` は無制限。範囲外のパックは登録しない
- `localeRef`: `{language, country, encoding}` SDK値。ロケール定義本体はOS側 `LANG_TABLE`（599-4）にあり、パックは参照だけを持つ
- `keyboard`: 画面キーボード配列定義
  （`{rows, symbols, shift}` または `null`＝内蔵配列）。599-9で使用開始
- `translationNotice`: LLM翻訳であることの明記文（その言語で書く）。原典・人手翻訳は `null`
- `strings`: カタログID→訳文。層A（`os.*`、ただし `os.loader.*` を除く）は登録時にPalm Latinバイト文字列へ変換する（CP1252系、… は0x85）。変換できない文字があるパックは全体を拒否する。層Cと `os.loader.*` はUnicodeのまま
- 英・日の同梱パックも同じ形（`tools/i18n-build-packs.js` が生成。日本語パックにはLLM翻訳の明記文が入る）

### マニフェスト形式 `parmos-i18n-manifest/1`（ロケール別ディレクトリに `manifest.json`）

- `format`／`locale`／`lang`／`packVersion`
- `files`: `[{role: 'pack'|'initialApp', file, size, sha256, type?, creator?, displayName?}]`。パックはちょうど1件
- `file` は大文字小文字まで正確な素のファイル名のみ（パス・`..`・先頭ドットは拒否。ToDo 610の教訓）。URLは `https://tatsushi.com/parmos/apps/<locale>/<file>` で大文字小文字を保持する
- 初期アプリ組はこのマニフェストで言語別に差し替え、取得自体は既存の初期アプリダウンロード経路（604）を再利用する（`url` と `sha256` を付け、取得後にハッシュ検証してからインストールする）

### 取得と保存

- 保存先はIndexedDB `parmos-backups` の `langpacks` ストア（DB版数3で追加）。1ロケール1レコード `{id: locale, v, packVersion, manifest, pack, packSha256, storedAt}`
- 起動時はネットワークなしでキャッシュ済みパックを全て登録する（オフライン再利用）。壊れた・範囲外のキャッシュは飛ばすだけで、起動不能にはならない
- `ensurePack(locale)`（599-6の選択画面が呼ぶ）：マニフェストを取得し、キャッシュと版数・ハッシュが同じならキャッシュを使う。新しければパックを取得してサイズとSHA-256を検証し、形式・ロケール・版数・対応範囲を確認してから保存・登録する
- 失敗時の扱い：ネットワーク不通でもキャッシュがあればそれを使う。キャッシュなしの取得失敗、ハッシュ不一致は再試行可能な失敗として返し、既存のキャッシュ・登録・言語設定は変えない。形式不正・範囲外は再試行不可の失敗として返す
- 専用テストは `test/todo599-5-langpack-test.js`（ダミードイツ語パック＋モック取得＋インメモリ保存）

## 599-4: ロケール定義形式とdeDE

- ロケール定義は `parmos.js` の `LANG_TABLE` 1エントリ＝1ロケールで、次を1セットで持つ：`id`／`code`（パックコード）／`name`／`nameId`／`nativeName`、`localeCode`／`countryCode`（ISO 639-1＋ISO 3166）、`language`／`country`（SDK LanguageType／CountryType）、`encoding`／`encodingFlags`（SDK CharEncodingTypeとフラグ）、`sjis`、`countryNameId`／`currencyNameId`（カタログID）、`currencySymbol`／`currencyUniqueSymbol`／`currencyDecimalPlaces`、`collation`（`palmLatin`／`sjis`）、`lmMeasurementSystem`、`defaults`（`dateFormat`／`longDateFormat`／`weekStartDay`／`timeFormat`／`numberFormat`／`measurementSystem`／`timeZoneMinutesWest`／`lmTimeZoneMinutesEast`）。
- `PrefSetPreference(prefLanguage)` でロケールを選ぶと `defaults` がsysPrefsイメージへ適用され、Prefs初期値（日付・長日付・週開始・時刻・数値書式、測定系、タイムゾーン）が追随する。起動時の保存イメージ復元では再適用しない。言語切替のたびに初期値で上書きされるため、書式のカスタマイズは切替で戻る。
- Om/Lmは定義から返す（`LmGetNumLocales` は3、`OmGetIndexedLocale(2)` は `deDE`、`lmChoiceUniqueCurrencySymbol` 14も追加）。非現在ロケールの書式は定義の初期値を返す（従来はenUS固定値で、timeFormatだけ0だったものが定義値になる）。
- ドイツ語文字列パックは599-12。パック未登録の言語を選ぶと文字列は英語へ落ちる（`parmI18nSetLang` のフォールバック）。Prefs言語パネルはまだ英・日のみ（`testapp/prefs.asm`）で、ドイツ語の露出は599-6（実施済み、上記599-6節）。

### deDE各値と出典（2026-12-26確認）

- language 2（`lGerman`）、country 8（`cGermany`）：Palm OS SDK 3.5 `Preferences.h` の LanguageType／CountryType。
- encoding 3（`charEncodingPalmLatin`、CP1252のPalm OS版）、encodingFlags 0x01（`charEncodingOnlySingleByte`）：SDK 3.5 `TextMgr.h`。西欧ロケール共通の符号化。
- 書式・通貨・測定系・タイムゾーン初期値：System `cnty` 10000（`CountryPreferencesType` 配列、`Preferences.h`）のcGermanyエントリを `bundleApp/System.prc` からデコード。dateFormat 2 `dfDMYWithDots`（31.12.95。`DateFormatType` に4桁年の短形式は無く、DD.MM.YYYYは範囲外）、longDateFormat 9 `dfDMYLongWithDot`（31. Dec 1995）、weekStartDay 1（月曜）、timeFormat 2 `tfColon24h`（13:00、24時間制）、numberFormat 1 `nfPeriodComma`（千区切り `.`、小数点 `,`）、通貨 Deutsche Mark／DM／DM・小数2桁、measurementSystem 1（metric）、旧符号化minutesWestOfGMT 60＝UTC+01:00（`prefTimeZone` では-60、`lmChoiceTimeZone` では+60）。enum名はSDK 3.5 `DateTime.h`／`Localize.h`／`Preferences.h` で確認。cntyのFrance／United Statesエントリが既知の解説値と一致することも確認済み。
- 通貨はPalm OS 3.5時代のDeutsche Mark。ユーロへの置き換えは未決定（推測で変えていない）。
- 通貨記号の位置（金額の前／後）はSDKのロケール設定に項目が無い（SDK 5 `LocaleMgr.h` のlmChoice一覧に無し）ため未モデル化。
- 夏時間はcnty上 `dsWesternEuropean`（3）だが、Parm OSは従来どおりモデル化しない。
- collationは符号化単位（`palmLatin`）で、äをaと同等に扱う等のドイツ語固有の並び順は未確認・未実装（599-8で扱う）。
- 英・日の `defaults` はcntyのJapanエントリではなくParm現行の工場出荷値（米国式書式・UTC+09:00）のまま。英⇔日切替の挙動を変えないため。`lmTimeZoneMinutesEast` も従来のLm値（enUS -480、jaJP +540）を維持。jaJPの `lmMeasurementSystem` はmetricのまま、Prefs初期値の測定系（0）とは分けて保持する。

## 599-3: ID参照化と同梱パック

- `catalog.json` が正本。`tools/i18n-build-packs.js` が `i18n/packs.js`（英・日パック＋`parmT(id, params)`／`parmI18nSetLang(code)`）を生成する。カタログを変えたら再生成する。ビルドと `check` は鮮度を検証する。
- パック形式は `parmos-i18n-pack/1`（`{format, packs: {en: {lang, strings}, ja: {...}}}`）。ダウンロードパックの本格形式は599-5で決めるが、この形を土台にする。
- 符号化：層Cと `os.loader.*`（ホスト側ログ用）はUnicode。層Aのその他はPalmバイト文字列（英語はPalm Latin、`…` は0x85。日本語はShift_JISバイト列）。OS描画とアプリメモリ経路は1文字＝1バイト前提のため。
- 現在言語の正本はParm OS設定（prefLanguage）。`parmos.js` がコンストラクタ／sysPrefs復元／PrefSet時に `parmI18nSetLang` で同期し、ホスト側（template.html）は表示追従のみ。工場出荷時は日本語。
- 静的HTMLは `data-i18n` 属性＋`applyHostI18n()` で流し込む。初期HTML文面は日本語のまま残し、日本語モードでは現行表示と一致する。
- 既定（日本語モード）では層Aが新規に日本語表示になる。英語モードでは層Cが新規に英語表示になる。現行と完全一致するのは「英語モードの層A」と「日本語モードの層C」。

## ファイル

- `catalog.json` — 翻訳対象文字列のカタログ（UTF-8）。英語が原典。
- `excluded.json` — 候補として検出したが翻訳対象外と判断した文字列と理由。
- `../tools/i18n-catalog.js` — 抽出・検査ツール。

## カタログ形式（parmos-i18n-catalog/1）

各エントリ:

```json
{
  "id": "os.button.cancel",
  "layer": "A",
  "en": "Cancel",
  "ja": "キャンセル",
  "context": { "screen": "dialogs", "kind": "button", "maxWidthPx": 72 },
  "confirmed": { "en": true, "ja": false }
}
```

- `id`: 安定ID。層Aは `os.`、層Cは `host.` で始める。一度付けたら変えない（変える場合は旧IDを残す判断を別途する）。
- `layer`: `A` = Parm OS本体（`parmos.js`、`prcloader.js`）、`C` = ホスト側（`template.html`）。層B（初期アプリPRC内リソース）は599-10の生成ツール側で扱う。
- `en` / `ja`: 英語原典と日本語。プレースホルダは `{name}` 形式で、意味は `context.placeholders` に書く。
- `context.screen` / `kind`: どの画面の何の部品か。`maxWidthPx` は表示幅の目安（層Aは160px画面基準、層Cは折り返し前提で `null`）。
- `confirmed.en` / `confirmed.ja`: 現行表示と一致している側が `true`。`false` の側はこの棚卸しで新規に訳したもので、599-3の移行時と599-12の画面確認で検証する。手直し済み訳文を再生成で上書きしないための確定フラグとしても使う。
- `sources`（任意）: 現行コードの文字列が連結断片などで `en`/`ja` と一致しない場合に、断片テキストを記録する。検査ツールはこれで候補と対応付ける。
- `note`（任意）: 注意事項。

## 棚卸し結果（2026-12-26、起点internal 384）

- 候補文字列346件（重複を除く）を全件分類し、未分類0件。
- カタログ291件：層A 131件、層C 160件。候補との対応は297件（連結断片や月名・曜日名の重複を含むため、エントリ数より多い）。
- 対象外50件。内訳：デバッグ・エラーログ30、識別子（FourCC、キー名）6、データベース内容（System MIDI Soundsの音名）6、データベース名4、コード（`use strict`）2、固有名詞1、ファイル形式マーカー1。候補との対応は49件（`Delete` はホスト側でキー名として対象外だが、同じ語がボタン名としてカタログ側にもあるため）。
- 対象外の方針：エラーログ本文と開発者向け診断表示は当面翻訳しない（ログを囲むホスト側UIはカタログ対象）。データベース名・内容、Creator ID、ファイル名、URL、版番号は翻訳しない。

## 現行表示の言語の偏り（重要）

- **層A（OS本体）は英語正**。ダイアログ、アラート、曜日・月名などは英語で表示され、日本語モードでも変わらない。日本語訳はこの棚卸しで新規作成した（`confirmed.ja: false`）。
- **層C（ホスト側）は日本語正**。⋯メニュー、案内、エラー表示は日本語で、英語訳を新規作成した（`confirmed.en: false`）。
- 例外として層Aにも日本語正の画面がある：削除済みリソースのアラート（`os.prunedAlert.*`）と、インストール失敗メッセージ（`os.loader.registerFailed`）。英語原典化で意味が変わらないよう、現行日本語を `ja` にそのまま残し、英語を新規訳として記録した。
- したがって599-3で英・日パックを同梱しても、現行表示と完全一致するのは「英語モードの層A」と「日本語モードの層C」だけである。残りの組み合わせは新規表示になるため、画面確認が要る。

## 検査ツールの使い方

```
node tools/i18n-catalog.js scan    # 候補一覧と分類。未分類があると終了コード1
node tools/i18n-catalog.js check   # カタログ検証（ID重複、en/ja欠落、プレースホルダ不一致、文脈欠落）＋候補の全件分類
node tools/i18n-catalog.js stats   # 件数集計
```

候補の定義：日本語を含む文字列、英語の句・大文字始まりの語、定型短ラベル（OK、AM、PM等）、連結断片（`Version `、`Delete "`等）。小文字単語のみの識別子・CSS・キー名は候補にしない。新しい表示文字列をコードに追加したら `check` が未分類として検出するので、カタログか対象外リストへ登録する。

## 未確認事項

- 新規訳（`confirmed` が `false` の側）の自然さと画面幅への収まりは未確認。599-3移行後と599-12で画面確認する。
- 連結で組み立てている文（カテゴリ削除確認、バックアップ確認、Import確認等）は、プレースホルダ化した形で記録したが、現行の語順・空白と完全一致するかは599-3で照合する。
- 小文字のみの表示ラベルが候補定義から漏れている可能性は未確認（現行コードでは該当例を確認できなかった）。

## 599-8 Latin-1拡張字形と符号化（2026-12-26）

- Palm Latin（charEncodingPalmLatin＝「Palm OS version of Microsoft
  Windows code page 1252」、SDK Reference Text Manager章）の定義済み
  レパートリーは0x80〜0xFFから未定義7字（0x81・0x8D・0x8E・0x8F・
  0x90・0x9D・0x9E）を除く121字。Ž/ž（0x8E/0x9E）はCP1252へ1997年に
  追加された字で、フォントの送り幅メトリクスにも現れないため対象外
  とした（実ROM未測定の推論。未確認）。正本は
  `tools/latin1-repertoire.js`。
- 文字フォント4種（std/bold/large/largeBold）へ各118字の字形を追加
  （既存の…・•とNBSPを除く定義済み全字）。記号フォント4種
  （symbol/symbol11/symbol7/led）はLatin範囲を持たないため対象外。
  既存字形のビットマップとメタデータは不変。生成は
  `tools/add-latin1-glyphs.js`（空の字形だけを埋め、手直し済み字形は
  上書きしない）。字形の最終判断は作者。
- ビルド時検査：`tools/build-fonts.js` が定義済み字形の欠けで
  ビルドを失敗させ、`tools/i18n-catalog.js check` が層A文字列の
  Palm Latin変換不能文字で失敗する。パック登録時の変換不能拒否は
  599-5のまま（Ž/žを含むパックも拒否されるようになった）。
- Txt系APIの文書プロトタイプ（SDK Reference、Text Manager章、
  2026-12-26確認）：`UInt16 TxtCharAttr(WChar inChar)`、
  `UInt16 TxtCharSize(WChar inChar)`、
  `Boolean TxtCharIsValid(WChar inChar)`、
  `Int16 TxtCharWidth(WChar inChar)`、
  `Int16 TxtCompare(const Char *s1, UInt16 s1Len, UInt16 *s1MatchLen,
  const Char *s2, UInt16 s2Len, UInt16 *s2MatchLen)`
  （TxtCaselessCompareも同形）。TxtCharIsPrint等はTxtCharAttrビット
  へのヘッダマクロでトラップではない。
- ドイツ語並び順はDIN 5007-1辞書式（ä≒a、ö≒o、ü≒u、ß=ss、強調は
  二次順序、大小区別なし比較では等しい）。ドイツ語ROMの実測表は
  未確認。英語モードのバイト順は不変。
- 入力経路：貼り付け・物理キーボード等の確定文字列は現在言語で
  符号化する（日本語=SJIS、他=Palm Latin）。画面キーボードの
  ドイツ語配列は599-9。

## 599-9 ドイツ語キーボード配列（2026-12-26）

- 配列定義の正本は `i18n/keyboards.json`
  （`parmos-i18n-keyboards/1`、ロケール別）。パック生成
  （599-11/599-12）が対象ロケールの定義を言語パックの
  `keyboard` フィールドへコピーする。ページは登録済みパックの
  定義だけを読むため、パック未取得の言語では内蔵配列のまま
  （取得失敗時の再試行画面でも壊れない）。
- `keyboard` 形式：`{rows: [[キー,...],...], symbols: {キー: 記号},
  shift: {キー: 文字列}}`。キーは1文字、記号・shift値は1〜2文字。
  パック検証（`parmValidateLangPack`）で、重複キー、1行13キー以上、
  未知キーへの記号、符号化不能なキー・記号（Palm Latinパック）を
  拒否する。英・日同梱パックは `keyboard: null` で、内蔵QWERTY配列
  （§4-76）の表示・動作は不変。
- ドイツ語（deDE）：上段 `qwertzuiopü`（11キー）、中段
  `asdfghjklöä`（11キー、下げ幅なし）、下段 `⇧ yxcvbnmß ⌫`。
  数字段と最下段（?123／,／SPACE／.／◀／▶／↵）は全言語共通。
  キーはflexで均等割りするため、11キー段は英・日よりやや狭い。
  ShiftはÄ・Ö・Ü（ä・ö・üの大文字）と、ß→`SS`（大文字ẞは
  Palm Latinに無いため）。記号レイヤーはドイツ語向けに
  e=€、c=§、ß=~等を割り当てた（全表は `keyboards.json`）。
  入力文字は599-8の経路でPalm Latinバイトとしてアプリへ届く
  （ä=0xE4、ö=0xF6、ü=0xFC、ß=0xDF、Ä=0xC4、Ö=0xD6、Ü=0xDC、
  €=0x80。Memo保存バイトで確認済み）。
- 言語切替・パック到着時は `applyHostI18n` がキーボードを
  再描画する。配列判定はホスト側のprefLanguage鏡像で行い、
  アプリ切替でOS側パック言語がずれても入力中に配列が変わらない。
- あわせて漏れを1件修正：アプリ切替時の `resetAppSession` が
  既定値取得用に作るダミー `PalmOS` のコンストラクタが、表示言語を
  工場出荷の日本語へ戻していた（599-3以来。英語・ドイツ語モードで
  アプリを切り替えるとOS・ホスト文字列が日本語へ戻り、同期側も
  言語不変とみなして直さなかった）。切替後に常駐側の言語へ
  再同期し、ホスト同期にもずれ修復を入れた。
- 専用テストは `test/todo599-9-keyboard-test.js`（定義検証、
  英・日不変、ドイツ語切替、Shift・記号レイヤー、Memoへの
  Palm Latinバイト入力、パック未取得時の内蔵配列維持）。
  ドイツ語文字列自体は599-12、サーバ実配置は599-13のため、
  実サーバでは現時点でDeutsch選択は取得失敗→再試行画面になり、
  配列切替はモックパックで確認した。スマホ確認は未実施。

## 599-10 ローカライズPRC生成ツール（2026-12-26）

層B（初期アプリPRC内リソース）の抽出・翻訳表・事前生成。
ツールは `tools/i18n-prc.js`、翻訳表は `i18n/app-strings.json`
（`parmos-i18n-app-strings/1`）。生成済みPRCはリポジトリに
入れず、既定の生成先 `i18n/out/<locale>/` はgitignore済み。

- 対象はPIM 4本・Prefs・Launcher・Systemの `tAIN`／`taic`
  （表示名）、`tSTR`、`tSTL`、`tAIS`（カテゴリ既定名とAddressの
  フィールド名）、`Talt`、`MBAR`、`tFRM`（タイトル・コントロール・
  ラベル・フィールド・リスト項目）。抽出は770件、うち翻訳対象
  614件（address 144、datebook 234、todo 84、memo 57、prefs 59、
  launcher 6、system 30）。対象外156件は空・区切り・文字なし・
  書式パターン（日付書式やUTCオフセット等）・版数／ビルド
  スタンプで、理由付きで表に残す。
- 安定IDは `app.<app>.<リソース種別>.<リソースID>.<スロット>`。
  文脈として種別・オブジェクトID・最大幅目安（部品の幅、ラベルは
  フォーム幅からの残り）・フォント・メニュー項目ID／コマンドキー
  を持つ。訳文は `translations[<lang>] = {text, confirmed}`。
  英語が原典で、訳が無い文字列は生成時に英語のまま残る。
- 生成は名前・Type・Creator・版を含む78バイトヘッダをそのまま
  複写し、リソース順序を保つ。翻訳対象文字列を持たない
  リソースはバイト同一、対象リソース内でも文字列バイトと
  文字列を指すオフセット以外は変えない（生成のたびに自己検証）。
  文字列長が変わる場合は `tFRM` のオブジェクト配置と `MBAR` の
  文字列オフセットを再計算する。部品の幅（bounds）は変えない
  ため、長い訳文のはみ出し確認は599-12の画面確認で行う。
- 符号化はPalm Latin（599-8のレパートリー）。Ž等、表せない文字を
  含む訳文は生成を失敗させる。`^1` 等のプレースホルダと `\r`
  等の制御文字は原典どおり訳文に含める必要がある（検証の
  本格化は599-11）。
- `node tools/i18n-prc.js extract` は既存の訳文を保って表を
  再生成し、`check` は表と現行PRCのずれ（版数／ビルドスタンプ
  の文面を除く）と訳文の符号化可否を検査する。`check` は
  `build.js` からも実行され、ずれがあるとビルドが失敗する。
- 生成ファイル名はPIMが `Address2.prc`／`Date2.prc`／`ToDo2.prc`／
  `Memo2.prc`（配置名の大文字小文字まで正確に。ToDo 610の教訓）、
  Prefs／Launcher／Systemは同梱名のまま。配置方法は599-13。
- 専用テストは `test/todo599-10-prcgen-test.js`（表と抽出の一致、
  無翻訳生成の全リソースバイト同一、全翻訳対象へÜを付けた
  ダミー生成の往復と対象外リソースのバイト同一、Žでの生成失敗、
  ダミーPIM 4本を原典アプリが作った既存データベースに対して
  起動し、タイトル表示・DB名不変・既存レコード保持を確認）。
  ドイツ語訳自体は599-12、サーバ実配置は599-13。スマホ確認は
  未実施。

## 599-11 翻訳パイプライン（2026-12-26）

用語集・制約付きLLM依頼・応答取り込み・自動検証・版記録。
ツールは `tools/i18n-translate.js`、用語集は
`i18n/glossary.json`（`parmos-i18n-glossary/1`、版数付き）。
ドイツ語訳の作成自体は599-12で、ここは仕組みのみ。

- 翻訳対象はカタログ326件（層A＋層C）と初期アプリ文字列
  614件（層B）の計940件。訳文は両表とも
  `translations[<lang>] = {text, confirmed, model,
  promptVersion, glossaryVersion, importedAt}` で持つ
  （カタログにも同じ形を導入）。`confirmed: true` は手直し
  確定で、取り込みでは上書きしない。
- 用語集は方針（表示名・略語・単位・プレースホルダ等）と
  言語別用語を持つ。用語の確度は3段階：`keep`（HotSync・
  Graffiti等の固有名詞、訳さない）、`standard`（Cancel→
  Abbrechen、Category→Kategorie等、一般的なドイツ語UI慣行
  として根拠を記録。ドイツ語ROMでは未測定）、`proposed`
  （Beam→Übertragen、Unfiled→Nicht zugeordnet等、未確認の
  候補。検証では警告止まりで、根拠なしに確定へ上げない）。
  ドイツ語のLLM翻訳明記文も用語集に持ち、パック生成時に
  `translationNotice` へ入る。
- 依頼生成（`request`）：指示文（応答形式、プレースホルダ
  `{name}`／`^0r`／`^f` 等の保持、Palm Latin符号化、幅予算、
  用語集・方針）と、ID・英語原典・文脈・最大幅目安・符号化
  種別・プレースホルダ一覧を持つエントリ列をJSONで出す。
  範囲指定・未訳のみ・バッチ分割に対応。
- 取り込み（`import`）：応答を検証し、合格分だけを表へ
  反映する。不合格は理由付きで一覧化して取り込まない。
  未知IDは拒否、依頼に対する欠落IDは報告、警告（未訳
  残り、proposed用語不一致等）は取り込んだうえで一覧化。
- 自動検証：ID欠落・余分、プレースホルダ一致（名前付きと
  Palmのキャレット形式）、制御文字（CR/LF/TAB）の個数、
  Palm Latin符号化可否（層Aの非Unicode分と層B。層Cは
  Unicodeのまま）、実測幅（`parmfont.js` の送り幅で測定し、
  最大幅目安を超え、かつ英語原典が収まっている場合は
  不合格。原典も超えている場合は警告。画面での最終確認は
  599-12）、用語集違反、未訳残り。
- 版記録：取り込み時にモデル名・プロンプト版・用語集版を
  エントリ単位と表単位（`translationProvenance`）に記録
  する。パック生成（`pack`）では599-5形式のパックに
  キーボード配列（599-9）と明記文と版記録
  （`translation: {method, models, promptVersions,
  glossaryVersion}`）を入れ、未訳IDは省いて英語
  フォールバックに任せる。層Bの訳文は599-10のPRC生成へ
  そのまま流れる。
- 専用テストは `test/todo599-11-translate-test.js`
  （ダミー応答で依頼生成→検証の各不合格ケース→取り込み→
  確定保護→統計・再検証→パック生成と599-5検証→PRC生成
  への接続を確認）。スマホ確認は未実施。製品コードの
  変更はない。

## 599-12 ドイツ語パック作成と画面確認（2026-12-26）

ドイツ語訳952件（カタログ326＋初期アプリ626）をLLM翻訳で
作成し、両表へ取り込んだ（モデル・プロンプト版1・用語集版2を
記録）。自動検証はエラー0、警告126件（原典と同一表記で正しい
もの、原典自体が幅予算を超えるアラート本文・チェックボックス
ラベル、用語集proposedのKalender2等）。初期アプリ626件には、
599-12で翻訳対象へ移した日付書式パターン表示12件
（T.M.J、Monat T, J等。選択は索引で行う表示ラベル）を含む。
UTCオフセット表示は対象外のまま。

- 表示名はAdresse2／Kalender2／Aufgaben2／Merkzettel2。
  末尾「2」を残すことと、通貨をドイツマルク（DM）のままに
  することは未決定事項の暫定扱いで、どちらも文字列レベルの
  変更で後から直せる。
- 狭いボタンでは用語集に短縮形を認めた（Cancel→Abbruch、
  30px枠のみAbbr.、Edit→Ändern、All Day→Ganztägig）。
  用語集は版2。
- Prefsのパネル名はコード内文字列（CAT0〜CAT3）で、フォーム
  資源だけ訳しても画面にFormatsが残った。生成ツールに
  コード文字列スロット（宣言した文字列がコード資源内に
  ちょうど1回現れることを検証し、枠内に収まる訳をその場で
  書き換える）を追加し、Formate／Sprache／System／Lizenzenを
  反映した。枠を超える訳は生成を失敗させる。
- 画面確認は実フレームバッファ25画面（Launcher、PIM 4本の
  一覧・編集・メニュー・詳細・表示オプション、Prefs全パネル、
  アラート、時刻設定）＋ホスト側UI文字列一覧。はみ出し・
  重なりは訳文短縮で修正した（Unfiled→Unzugeordnet、
  Adresse ändern、Prefsラベル、チェックボックスラベル等）。
  Launcherのアプリ格子はヘッドレス単体起動では空（登録済み
  アプリが無いため）で、格子内の表示名確認は未実施。
- ドイツ語パック（326文字列、QWERTZ配列、LLM翻訳明記文、
  版記録入り）とドイツ語初期アプリ7本（PIM 4＋Prefs／
  Launcher／System）を生成できる。生成物はi18n/out/deDE/で
  コミットしない。サーバ配置と実URL検証は599-13。
  マニフェスト生成ツールはまだ無く、599-13で用意する
  （Creator/Typeは実PRCから取ること。LauncherはNLCH、
  Systemはrsrc/psys）。
- 専用テストは `test/todo599-12-german-pack-test.js`
  （網羅・検証・パック・生成PRC・モックサーバでの実パック／
  実PRC取得とインストール・ドイツ語Memo起動）。
  スマホ確認は未実施。

## 599-13 サーバ配置と実URL検証（2026-12-26、第1フェーズ）

マニフェスト生成ツール `tools/i18n-manifest.js` を用意した。
`build` は `i18n/out/<locale>/` の生成物（パック1件＋初期アプリ
PRC）から `manifest.json` を作る。type/creator/表示名は実PRCの
ヘッダ（0x3C/0x40）とtAINから取り、推測値にしない。`verify` は
配置ディレクトリとマニフェストの一致（サイズ・SHA-256・identity、
余分なファイルなし）を検査する。`list` は配置一覧（大文字小文字まで
正確な名前、サイズ、SHA-256、配置先URL）を出す。`verify-urls` は
配置後に、ページが実際に取得するURLそのままをGETし、ステータス・
受信バイト数・SHA-256をマニフェストと突き合わせる（開発VMの
プロキシがContent-Lengthを落とすためHEADではなくGETで測る）。
手順と現行サーバ実測は `i18n/placement.md`。

- deDE組（packVersion 1、9ファイル）は生成・検証済みで、配置待ち。
  2026-12-26 19:54 JSTの実測では `deDE/` 配下9URLすべて404。
  ルート初期アプリ7本は大文字名で200・サイズ一致、小文字PIM名は
  404（国際化ブランチのカタログはまだ小文字名で、本体610の修正は
  main追随599-16で取り込む）。
- 応答に `Access-Control-Allow-Origin` は無い。同一オリジン
  （tatsushi.com/parmos/）では不要で、GitHub Pages・ダウンロード
  HTML・Spaceからは取得できない（既知事項）。対応はサーバ設定の
  追加で、判断はユーザー。
- 英・日組はHTML同梱パック＋ルート配置7本の共用で、`enUS/` /
  `jaJP/` ディレクトリは現行コードでは使わないため作らない。
- 配置そのものはユーザー作業。配置後に `verify-urls` で実URL検証し、
  スマホでのDeutsch選択確認を依頼する。
- 専用テストは `test/todo599-13-manifest-test.js`（実ヘッダからの
  identity、ハッシュ一致、改変・欠落・余分ファイル・大文字小文字
  違いの検出、配置一覧、ローカルサーバでの実URL検証）。

## 用意された訳語表（glossary.txt／deDE.txt／jaJP.txt、2026-12-26受領）

PIMローカライズは別のLLMが担当し、訳語表は用意されたものを使う
（ユーザー指示2026-12-26。ねいろは訳語表・用語集を新規に作ったり
作り替えたりしない）。受領した3ファイルを内容無変更で `i18n/` に
置いた。既存の `i18n/app-strings.json`（翻訳表）と
`i18n/glossary.json`（用語集）は作り替えていない。

- `i18n/glossary.txt`：共通語83件。英語1件につき de は最大3形
  （full/short/very short）、ja は最大2形。コントロールでは収まる
  最長形、メニュー・アラート・文字列では先頭形を使う。
- `i18n/deDE.txt`：変換223件（encoding cp1252、language de）。
  セクション [*]／[Memo]／[ToDo]／[Address]／[Datebook]／[System]。
  `"英語" [@リソースID] = "訳"` 形式。
- `i18n/jaJP.txt`：変換224件（encoding cp932、language ja）。
  deDEとのキー差分は [Datebook] "Day" @1426 の1件のみ（ja側のみ）。
  Shift-JISに無い「•」「–」は「・」「－」を使う旨が冒頭に記載。
- いずれもLLM（Claude）翻訳で、ネイティブ未確認と明記されている。

検証（2026-12-26、開発VM）：重複キーなし、空訳なし、プレース
ホルダ（`#`、`xxxx`、`\r`）の個数不一致なし、全訳文が宣言符号化
（cp1252／cp932）で符号化可能。glossaryの形は全件が長い順で、
de 1〜3形・ja 1〜2形、欠落なし。原典と同一表記の訳は de 12件・
ja 11件（プレースホルダ・書式見本等）。

先に受領したドイツ語PRC 5本（Address2／Date2／Memo2／ToDo2／
System）との照合：deDE.txt 223件中222件が、対応アプリのPRC内に
訳文バイト列として存在した（`\r`→CR/LF、`…`→0x85／`...` の
符号化差を吸収した照合。生バイト完全一致は212件）。不一致1件は
[Address] "Delete Address..." = "Adresse löschen..." で、PRC内は
"…"（0x85）形の別エントリが使われている。glossaryの de は
83件全件でいずれかの形がPRC内に存在し、先頭形の存在は69件
（残り14件は短縮形が使われている）。

接続点と不足物：3ファイルの形式は `tools/rcp_i18n.py` が読む前提
だが、同ツールはワークツリーに無い（受領していない）。既存の
生成ツール `tools/i18n-prc.js` は `i18n/app-strings.json` を読む
別経路で、この訳語表を直接は読まない。再生成には rcp_i18n.py
（または同等の変換器）の受領が必要で、勝手に作らない。599-15
（追加手順の文書化）へは、この訳語表をPIMローカライズの正本と
すること、再生成手順、誤訳修正の受け付け方を引き継ぐ。

### 試験中は全同梱、本番はダウンロード（2026-12-26決定）

ユーザー決定：「試験中はHTMLにすべて同梱し、本番リリース時は
ダウンロードするようにします。」テスト環境ではダウンロード
できないため。

- 配置パッケージ（deDE／jaJP）は本番リリース時のダウンロード用
  として引き続き準備する。jaJP組は、受領した日本語PRC 5本
  （Address2／Date2／Memo2／ToDo2／System）＋現行同梱の
  Preferences／Launcher＋同梱日本語パックから取り出した
  ja.pack.json で9ファイル構成とし、マニフェスト検証済み。
  現行仕様では日本語パックはHTML同梱、初期アプリはルート配置
  7本共用で jaJP/ は使わない前提のため、この配置パッケージは
  本番で日本語組もダウンロード方式に寄せる場合の準備物であり、
  現行コードは jaJP/ を取得しない（製品コード変更はしていない）。
- 試験用のテスト前ビルドは、言語パックとPIM（ドイツ語5本・
  日本語5本、Prefs/Launcher含む初期アプリ組）をすべてHTMLに
  同梱し、ダウンロードなしで使える形にする。同梱ビルドは
  PARM_EMBED_ALL=1 で i18n/out/<locale>/ の組を埋め込む方式
  （599-15で build.js／template.html へ正式に組み込んだ。
  本番ビルドは環境変数なしで従来どおりダウンロード方式）。
  599-14完了後にドイツ語組を i18n/out/deDE/ へ実差し替えした
  （ユーザー提供5本そのもの。Memoの「Memo # von 」確認済み、
  マニフェスト verify 通過）。

## 599-15 開示と修正受付、追加手順の文書化（2026-12-26）

- LLM翻訳の明記：言語パックの `translationNotice`（独・日）と
  PrefsのLicences画面（`testapp/prefs.asm` の LIC_TEXT、英語）に、
  LLM翻訳であること、提供された訳語表をもとにしていること、
  ネイティブ確認が未実施であること、誤りを含む可能性、修正提案は
  GitHub Issueで受け付けることを明記した。英語は原典のため明記
  なし。明記文の変更に伴い de/ja パックの packVersion を2へ上げ、
  マニフェストを再生成した。
- GitHub Issueの誤訳報告テンプレート：
  `.github/ISSUE_TEMPLATE/translation-correction.md`
  （言語、アプリ、画面、現在の訳、提案、根拠）。
- 新言語追加と誤訳修正の手順書：`i18n/adding-a-language.md`。
  用意された訳語表（glossary.txt形式＋<locale>.txt形式）とPRCを
  受け取る前提で、取り込み→照合→配置パッケージ→試験中は
  全同梱／本番はダウンロード、の流れを記載した。再生成ツール
  `tools/rcp_i18n.py` は未受領で、勝手に作らない。
- 製品コード変更：Prefs Licences明記、全同梱ビルド経路
  （build.js／template.html）。テスト前ビルド（全同梱版）を
  ユーザーへ渡した後に、デグレードテスト／スイープテストを
  実行する前提。

### 提供Prefsへの明記文（2026-12-27決定）

ユーザー提供のドイツ語・日本語Prefs 2本にはLicencesのLLM翻訳
明記文が入っていないが、追加は行わない。明記は言語パックの
`translationNotice` と同梱Prefs（`bundleApp/Preferences.prc`）
のみでよい（ユーザー決定2026-12-27）。

## 599-21 フランス語（frFR）／599-22 イタリア語（itIT）追加（2026-12-27）

- ユーザー提供PRC各7本（PIM 4＋Prefs＋Launcher＋System）を
  そのまま `i18n/out/frFR/`／`i18n/out/itIT/` に置いた（生成物は
  gitignore、コミットしない）。DB名・Type/Creator・版は従来組と
  同一で、差分はローカライズ対象リソースのみ（Launcher／Prefsは
  code内蔵文字列のみ、長さ不変）。表示名は仏 Adresses2／Agenda2／
  Mémo2／Tâches2、伊 Indirizzi2／Agenda2／Memo2／Impegni2
  （末尾「2」維持）。
- 辞書・変換テキスト（frFR.txt／itIT.txt形式）は未提供のため、
  PIM文字列の照合は未実施。勝手に作らない。再生成には
  `tools/rcp_i18n.py` と訳語表の受領が必要。
- ロケール定義：仏 lFrench 1／cFrance 7、伊 lItalian 3／
  cItaly 12（SDK Preferences.h、cnty 10000索引と一致）。
  書式・通貨初期値はcntyエントリ（仏：31/12/95、月曜始まり、
  24時間制、nfSpaceComma、Franc／F／FRF・小数2桁。伊：
  31/12/95、月曜始まり、tfDot24h、nfPeriodComma、Italian
  Lira／L.／L.・小数0桁）。通貨はPalm OS 3.5時代の値のまま
  （ユーロ化は未決定、ドイツ語DMと同じ扱い）。夏時間は
  未モデル化。
- OS・ホスト側文字列333件を各言語LLM翻訳し、カタログへ
  取り込み（検証エラー0、警告は英語同一等）。言語パック
  （fr.pack.json／it.pack.json、packVersion 1、LLM翻訳明記文
  入り）とキーボード配列（仏AZERTY＋èéàùç、伊QWERTY＋
  èòàùì。記号レイヤーは未確認候補）を用意した。カタログ
  追加6件に伴いドイツ語パックはpackVersion 3へ更新。
- 配置パッケージはマニフェスト生成・verify通過。サーバ実配置
  （`parmos/apps/frFR/`、`parmos/apps/itIT/`）と実URL検証、
  スマホ確認は未実施（599-13の残作業に含める）。

## 599-32 スペイン語（esES）追加（2026-12-28）

- ユーザー提供PRC 7本（PIM 4＋Prefs＋Launcher＋System）を
  `i18n/out/esES/` に置いた（生成物はgitignore、コミット
  しない）。表示名は Direcciones2／Agenda2／Notas2／Tareas2
  （末尾「2」維持）。Preferencesは他言語版と同様に
  `tools/i18n-prefs.js` で新方式（言語リストをOS側から取得、
  リスト高さ全言語分）へ再生成した（提供翻訳は保持、新規
  翻訳なし）。
- 辞書・変換テキスト（esES.txt形式）は未提供のため、PIM
  文字列の照合は未実施。勝手に作らない。
- ロケール定義：lSpanish 4／cSpain 19（cnty 10000索引19と
  一致）。書式・通貨初期値はcntyエントリ（31/12/95、月曜
  始まり、24時間制、nfPeriodComma、Peseta／Pts／Pts・小数
  0桁、UTC+01:00）。通貨はPalm OS 3.5時代の値のまま
  （ユーロ化は未決定）。夏時間は未モデル化。
- OS・ホスト側文字列336件をLLM翻訳し、カタログへ取り込み
  （検証エラー0）。言語パック（es.pack.json、packVersion 1、
  LLM翻訳明記文入り）とキーボード配列（QWERTY＋ñ・áéíóú、
  記号レイヤーに¡¿。未確認候補）を用意した。カタログ追加
  3件に伴い他言語パックはpackVersionを各+1した。
- 配置パッケージはマニフェスト生成・verify通過。サーバ実配置
  （`parmos/apps/esES/` と languages.json更新）と実URL検証、
  スマホ確認は未実施（599-13の残作業に含める）。
