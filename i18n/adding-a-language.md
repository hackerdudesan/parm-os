# 新言語追加と誤訳修正の手順（ToDo 599-15）

Parm OS国際化で、新しい言語を追加するときと、誤訳を修正するときの
手順。仕様決定（2026-12-26）は次のとおり。

- 原典言語は英語。初回起動時に利用者に言語を選択させる。
- 方式は事前生成方式。言語パックと初期アプリ組を事前に作って
  サーバに置き、言語選択時にその言語の組をダウンロードする。
  本家Palm OSのオーバーレイ方式は実装しない。
- 初期アプリの表示名（`tAIN`）も翻訳する。データベース名は
  変えない。表示名の末尾「2」は残す。第三者アプリ名は対象外。
- 英語・日本語の言語パックはHTML同梱、他言語はダウンロード。
  PIMは全言語ダウンロード（本番リリース時）。
- 試験中は言語パックとPIMをすべてHTMLに同梱し、本番リリース時は
  ダウンロードする（2026-12-26決定。テスト環境ではダウンロード
  できないため）。
- LLM翻訳であることを明記し、誤訳修正はGitHub Issueで受ける。
- Palm OS SDKに LanguageType／CountryType の値が無い言語・国は、
  追加する段階で改めて決める。勝手に値を割り当てない。

## 訳語表の扱い

PIMアプリのローカライズは別のLLMが担当し、訳語表は用意された
ものを使う。こちらでは訳語表・用語集を新規に作ったり作り替えた
りしない（ユーザー指示2026-12-26）。今後必要になったら、別の
言語用のものもユーザーが提供する。

受領済みの訳語表（内容無変更で `i18n/` に置く）:

- `i18n/glossary.txt`：共通語の辞書。英語1件につき、言語ごとに
  最大3形（full／short／very short）。コントロール（ボタン・
  ラベル・チェックボックス・リスト）では収まる最長形、メニュー・
  アラート・文字列では先頭形を使う。
- `i18n/deDE.txt`：ドイツ語変換テキスト（encoding cp1252）。
- `i18n/jaJP.txt`：日本語変換テキスト（encoding cp932）。
  Shift-JISに無い「•」「–」は「・」「－」を使う。

いずれもLLM翻訳で、ネイティブ未確認と明記されている。既存の
`i18n/app-strings.json`（翻訳表）と `i18n/glossary.json`（用語集）
は作り替えない。

不足物：3ファイルの形式は `tools/rcp_i18n.py` が読む前提だが、
同ツールは未受領である。再生成にはその受領が必要で、勝手に
作らない。既存の `tools/i18n-prc.js` は翻訳表を読む別経路で、
この訳語表を直接は読まない。

## 新言語追加の流れ

1. ユーザーから、その言語の辞書・変換テキスト
   （`glossary.txt` 形式＋ `<locale>.txt` 形式）と、生成済みPRC
   （PIM 4本＋System。Prefs／Launcherが含まれる場合はそれも）を
   受け取る。
2. 訳語表を内容無変更で `i18n/` に置く。検証する：重複キー、
   空訳、プレースホルダ（`#`、`xxxx`、`\r` 等）の個数一致、
   宣言符号化で全訳文が符号化可能か、辞書の形の数と順序
   （長い順）。問題があれば一覧化し、勝手に直さない。
3. 変換テキストとPRCの文字列を照合する（照合範囲と不一致件数・
   内訳を明示する。符号化差は吸収してよいが、その旨を書く）。
4. ロケール定義を確認する：language／country はSDK実在値、
   符号化、日付・時刻・数値・通貨書式、週開始曜日、並び順、
   タイムゾーン初期値。公式SDK文書とSystem `cnty` リソースで
   確認し、出典を記録する。推測で決めない。
5. 言語パックを用意する：文字列、キーボード配列定義、版数、
   対応Parm OS版範囲、LLM翻訳の明記文（下記）を含む。
   キーボード配列は言語パックに持たせる。
6. 配置パッケージを作る：`i18n/out/<locale>/` に
   `manifest.json`、`<lang>.pack.json`、初期アプリ組を置き、
   マニフェストを生成して `verify` で一致を確認する。
   提供Prefsが旧方式（言語リスト焼き込み）の場合は、
   `node tools/i18n-prefs.js build --locale <locale>` で
   新方式（言語リストをOS側から取得、599-25）へ再生成する
   （599-27）。提供された翻訳バイト（フォーム、カテゴリ名、
   Licences本文）はそのまま保持され、新規翻訳は作らない。
   再生成したらパック版数を上げてマニフェストを作り直す。
   ファイル名は大文字小文字まで正確に（サーバは大文字小文字を
   区別する）。生成済みPRC・パックはリポジトリにコミットしない。
7. 起動・表示確認：既存データベースに対してPIMが起動し、
   既存レコードが保持されること、データベース名が不変である
   ことを確認し、主要画面を撮影する（どのアプリ・どの画面か
   明記する）。
8. 試験中は全同梱ビルドで渡す：`PARM_EMBED_ALL=1` でビルドすると、
   初期アプリと言語パック、`i18n/out/<locale>/` の各言語組が
   HTMLに同梱され、ダウンロードなしで使える。同梱内容は
   実ファイルで確認する（対象PRCがバイト同一で入っていること）。
   テスト前ビルドは、デグレードテスト／スイープテストの前に
   ユーザーへダウンロードできるHTMLで渡す。
9. 本番リリース時はダウンロード方式にする：配置パッケージを
   サーバの `parmos/apps/<locale>/` へ置く（配置はユーザーの
   作業）。配置後は、ページが実際に取得するURLそのままで
   全ファイルのステータス・バイト数・SHA-256を検証する。
   似た名前・似たURLでの確認は確認にならない。

## 誤訳修正の流れ

1. GitHub Issueで受け付ける。テンプレートは
   `.github/ISSUE_TEMPLATE/translation-correction.md`
   （言語、アプリ、画面、現在の訳、提案、根拠）。
2. 修正は訳語表側で行う。用意された訳語表をこちらで作り替え
   ないため、修正版の訳語表とPRCの提供を受けるか、提供者と
   合意した範囲で直す。
3. 修正後の組で照合・配置パッケージ再生成・マニフェスト検証を
   行い、パック版数（packVersion）を上げる。
4. 試験中は全同梱ビルドで確認し、本番はサーバ配置後に実URL
   検証を行う。

## LLM翻訳の明記

- 言語パックの `translationNotice` に、その言語で明記する。
  内容は、LLM翻訳であること、提供された訳語表をもとにしている
  こと、ネイティブ確認が未実施であること、誤りを含む可能性、
  修正提案はGitHub Issueで受け付けること。
  - ドイツ語：`Die deutsche Übersetzung wurde mit einem LLM aus
    bereitgestellten Übersetzungstabellen erstellt, ist noch
    nicht von Muttersprachlern geprüft und kann Fehler enthalten.
    Korrekturvorschläge bitte als GitHub Issue einreichen.`
  - 日本語：「OS画面の日本語表示は、提供された訳語表をもとに
    LLMで翻訳したもので、ネイティブ確認は未実施です。誤りを
    含む可能性があります。修正提案はGitHub Issueでお願いします。」
  - フランス語：`La traduction française a été réalisée avec
    un LLM, n'a pas encore été relue par des locuteurs natifs
    et peut contenir des erreurs. Merci de proposer vos
    corrections sous forme d'issue GitHub.`
  - イタリア語：`La traduzione italiana è stata realizzata
    con un LLM, non è ancora stata rivista da madrelingua e
    può contenere errori. Le proposte di correzione possono
    essere inviate come issue su GitHub.`
  - スペイン語：`La traducción al español se ha realizado
    con un LLM, aún no ha sido revisada por hablantes nativos
    y puede contener errores. Las propuestas de corrección
    pueden enviarse como incidencias (issues) en GitHub.`
  - 英語は原典のため明記なし（`translationNotice: null`）。
- PrefsのLicences画面にも英語で明記する（`testapp/prefs.asm`
  の LIC_TEXT）。訳語表が提供されたものであること、ネイティブ
  確認が未実施であること、GitHub Issueで修正提案を受け付ける
  ことを含む。

## 残作業・未確認

- `tools/rcp_i18n.py` は未受領。再生成手順は受領後に確定する。
- フランス語・イタリア語の辞書・変換テキストは未提供（PRC 7本
  ずつは受領済み、599-21／599-22）。PIM文字列照合は未実施。
- サーバ実配置と配置後の実URL検証は599-13の残作業。
- main取り込み準備は599-16。
- スマホ実機確認、訳文の自然さ（ネイティブ確認）は未実施。

## 言語リストとPrefs（ToDo 599-25）

言語リストの正本はparmos側（`parmos.js` の `LANG_TABLE`）で、
Prefsには焼き込まれていない。Prefsは開くたびにOSの利用可能
言語リスト（'Parm'フィーチャ4）を読み、初回言語選択も同じ
集合（同梱・取得済み・サーバ一覧 `languages.json`）を表示する。
したがって言語追加時に全言語用Prefsを更新する必要はない。
サーバへ新しい言語を置いたら `languages.json` へ追加すること
（生成は `tools/i18n-manifest.js index`、手順は placement.md）。
なお、提供されたローカライズ済みPrefs（旧方式でリストを焼き込んだ
もの）は、その言語の組が差し替わるまで従来のリストを表示する。
