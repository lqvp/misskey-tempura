# Preference architecture rework design

Status: implementation in progress

この文書は、Misskey-Tempura のクライアント設定保存・同期・バックアップ構造を rework するための設計案。現行の「プロファイル所有権が曖昧で、backup・可搬性・同期の意味が混ざっている」問題を、保存モデルから整理し直すことを目的とする。

## Current implementation status

このPR時点で実装済みなのは、backend registry revision/CAS/bulk detail/conflict current value/registryRemoved/値サイズ上限、bootloader 分離、AuthBook の IndexedDB 正本化、AuthBook memory hydrate、複数 tab 間の AuthBook memory 反映、invalid token の非破壊退避、account 単位 logout と端末初期化の分離、Preference v2 の Profile/Overlay/SyncManifest document 永続化、IndexedDB 正本 + memory hydrate、明示的な `SyncLink` を使う profile sync、document 別 cloud backup、manual export bundle、配列項目の削除を表す item tombstone、vector clock ベースの entry merge、device-scoped override の解決である。cloud backup/export は portable owner に属する overlay だけを含め、他 account の overlay や device overlay は束ねない。`localStorage` / Pizzax / `prefer.s.accounts` は互換 mirror として残っている。`PreferencesManager` は移行期間中は legacy-shaped profile を操作し、永続化層が v2 document へ分解する transitional architecture である。Pizzax state の `clientState` 移行、profile 切替 UI、multi-host owner sync は未実装である。

## 背景

現行実装では、次の責務が `PreferencesManager` / Pizzax / localStorage / registry / logout処理へ混在している。

- 認証情報とアカウント一覧
- portable な設定プロファイル
- account/server/device ごとの上書き値
- tips や最近使った項目などの状態
- cloud backup
- live sync
- import/export
- 競合 UI
- メニュー生成
- logout 時の削除

特に重要な問題は、プロファイルが「クライアント/端末のもの」なのか「特定アカウントの registry に置かれたデータ」なのか曖昧なこと。これにより、backup と可搬性と同期の意味が混ざり、ログアウトやアカウント切替の挙動も安定しない。

## 確定した設計判断

| 論点 | 決定 |
| --- | --- |
| Profile 所有権 | 端末所有。registry は正本ではなく backup / replica / transfer の置き場 |
| Profile 同期 | 現在アカウントから推論せず、`SyncLink` で明示リンク |
| account-dependent 設定 | account 所有の別 document に分離 |
| logout | Profile / 非-sensitive state は残す。端末初期化は別操作 |
| sync 方式 | Profile sync と Key sync を分離して共存 |
| local storage | Auth も Preference も IndexedDB 正本 + memory hydrate |
| overlay 所有 | `profileId` を持たず、owner 軸で共有 |
| backup/export | cloud backup は document 別。manual export だけ bundle を許可 |
| CAS 非対応サーバー | v2 live sync は無効。manual backup/restore のみ許可 |

## 用語

### Document

永続化される論理データ単位。それぞれ独立した所有権・寿命・sync 方針を持つ。

### Profile

端末所有の portable な base preference document。アカウントやサーバーに依存しない基本設定だけを持つ。

### Overlay

account/server/device などの文脈による上書き値。Profile に内包せず、owner 軸で独立して管理する。

### Registry

サーバー側の key-value 保存領域。正本ではなく、backup/replication/transfer の transport として使う。

### SyncLink

Profile をどのアカウントの registry と同期するかを示す、端末内の明示的なリンク情報。

## Document model

```txt
AuthBook                  account 一覧 / token / current account
PreferenceProfile         portable base values
PreferenceOverlay         server/account/device override values
DeviceState               tips などの端末状態
SyncLink                  profileId と registry 座標の明示リンク
SyncManifest              key sync policy / tombstone / clock
```

### AuthBook

```ts
type AccountKey = `${string}/${string}`; // host/userId

interface AuthAccount {
	host: string;
	accountId: string;
	username: string;
	token?: string;
	userCache?: unknown;
	status?: 'active' | 'invalid' | 'unknown';
	updatedAt: number;
	order?: number;
}

interface AuthBook {
	schemaVersion: 2;
	currentAccountKey: AccountKey | null;
	accounts: Record<AccountKey, AuthAccount>;
}
```

- token は registry に置かない
- Service Worker からも読めるよう IndexedDB に保存する
- account 一覧、token、current account を別々の storage に散らさない
- token 不整合時は boot を止めず、`invalid` / `unknown` として recovery UI へ進める

### PreferenceProfile

```ts
type KnownPrefKey = keyof typeof PREF_DEF;
type PrefKey = KnownPrefKey | (string & {});

type ProfileId = string;
type DeviceId = string;

type LogicalClock = {
	deviceId: DeviceId;
	counter: number;
	wallTime: number;
	versions: Record<DeviceId, number>;
};

type ValueEntry<T = unknown> = {
	value: T | null;
	modifiedAt?: number;
	clock?: LogicalClock;
	deleted?: true;
};

interface PreferenceProfileDocument {
	schemaVersion: 2;
	kind: 'preference-profile';
	id: ProfileId;
	name: string;
	baseValues: Partial<Record<PrefKey, ValueEntry>>;
	clientVersion?: string;
}
```

- default 値は保存せず、保存された override だけを持つ
- 未知 key は削除しない
- `accounts` や token は含めない
- account/server/device override は含めない

### PreferenceOverlay

```ts
type ValueSlot =
	| { layer: 'profile'; profileId: ProfileId }
	| { layer: 'server'; host: string }
	| { layer: 'account'; host: string; accountId: string }
	| { layer: 'device'; deviceId: DeviceId };

interface PreferenceOverlayDocument {
	schemaVersion: 2;
	kind: 'preference-overlay';
	slot: Exclude<ValueSlot, { layer: 'profile' }>;
	values: Partial<Record<PrefKey, ValueEntry>>;
}
```

- overlay は `profileId` を持たない
- active profile を切り替えても、account/server/device overlay は残る
- Profile は「環境全体のスナップショット」ではなく「portable な基本設定セット」

### SyncLink

```ts
type AccountRef = {
	host: string;
	accountId: string;
};

type RegistryCapability =
	| { status: 'supported'; revisionCas: true; bulkDetail: true }
	| { status: 'unsupported' }
	| { status: 'unknown'; lastError: string };

interface SyncLink {
	schemaVersion: 2;
	profileId: ProfileId;
	owner: AccountRef;
	registry: {
		scope: string[];
		key: string;
	};
	capability: RegistryCapability;
	createdAt: number;
	lastSeenRemoteRevision?: number;
	status: 'active' | 'paused' | 'unsupported' | 'detached';
}
```

- registry 座標を現在アカウントから推論しない
- token 自体は持たず、AuthBook の account を参照する
- token 失効時は `detached` にするだけで Profile は消さない
- CAS / bulk detail に未対応のサーバーでは live sync を有効化しない

### SyncManifest

```ts
type SyncSubject = {
	key: PrefKey;
	slot: ValueSlot;
};

type SyncPolicyEntry = {
	enabled: boolean;
	clock?: LogicalClock;
};

interface SyncManifest {
	schemaVersion: 2;
	profileId: ProfileId;
	policies: Record<string, SyncPolicyEntry>; // serialized SyncSubject
}
```

- sync フラグを値本体へ埋め込まない
- `meta.sync` のような preference value 内の混在を避ける
- sync 無効化は remote entry を消すのではなく `enabled=false` にする

## Local storage architecture

Auth も Preference も IndexedDB を正本とし、boot 時に memory hydrate する。以後の UI からの読み出しは memory に対して同期的に行い、write は memory 即時反映 + IndexedDB への永続化 queue とする。

### IndexedDB schema

```txt
misskey-client-v2
├─ meta
│   └─ schemaVersion / deviceId / migrationState
├─ authAccounts
│   └─ key: `${host}/${accountId}`
├─ authMeta
│   └─ currentAccountKey / lastBootAt / recoveryState
├─ preferenceProfiles
│   └─ key: profileId
├─ preferenceOverlays
│   └─ key: encoded slot
├─ syncLinks
│   └─ key: profileId
├─ syncManifests
│   └─ key: profileId
└─ clientState
    └─ Pizzax 相当の state を将来移行する領域
```

`authAccounts` は Service Worker から直接読む。これにより、frontend と Service Worker が別の storage 規約を読む問題を防ぐ。

### write path

```txt
UI commit
  ↓
memory snapshot 更新（同期）
  ↓
changed event 発行（同期）
  ↓
IndexedDB transaction へ enqueue
  ↓
sync scheduler へ通知
```

- `commit()` は async にしない
- UI は従来通り即時反映する
- 永続化失敗は別途 surface する
- 永続化完了を待つ必要がある場面だけ `persistence.flush()` を使う

### tab 間連携

IndexedDB へ移ると localStorage の `storage` event は使えないため、明示的な BroadcastChannel を使う。

```txt
BroadcastChannel('client-documents')
  type: 'auth-changed' | 'preference-committed' | 'profile-replaced'
  key/slot/profileId
  sourceTabId
  clock
```

受信側は全 reload ではなく、該当 document だけ memory へ適用する。account 切替は従来通り full reload でよい。

## Boot architecture

現行の最大問題は、`_boot_.ts` が boot module を static import し、そこから `$i` / `store` / `prefer` / `accounts` が migration 前に初期化されてしまうこと。

新しい boot は次の順序にする。

```txt
0. bootloader
   - feature module を static import しない

1. storage bootstrap
   - IndexedDB open / schema migration
   - legacy localStorage / legacy IndexedDB から offline migration
   - network アクセスはしない

2. hydrate
   - AuthBook を memory へ読む
   - PreferenceWorkspace / Profile / Overlay / SyncManifest を memory へ読む

3. dynamic import
   - mainBoot / subBoot を初めて import
   - この時点で $i / prefer / store は同期アクセス可能

4. app 起動
   - UI mount

5. async services 開始
   - refreshCurrentAccount
   - ProfileSyncEngine
   - KeySyncEngine
   - auto backup
   - plugin / recommended preference など
```

疑似コード:

```ts
await bootstrapClientStorage();

if (subBootPaths.some(path => location.pathname.startsWith(path))) {
	const { subBoot } = await import('@/boot/sub-boot.js');
	subBoot();
} else {
	const { mainBoot } = await import('@/boot/main-boot.js');
	mainBoot();
}
```

`bootstrapClientStorage` は `os` / `i18n` / `prefer` / `store` / `accounts` を import しない。失敗時も spinner で止めず、safe mode または sign-in/recovery UI へ進める。

## Module dependency boundaries

```txt
bootstrap
  ↓
auth / preferences-core / state-store
  ↓
sync / backup / lifecycle
  ↓
accounts / signout / UI / boot
```

必要な分離:

- `preferences/utility.ts` は `prefer` singleton を import せず、engine と AuthBook を引数で受け取る
- `Pizzax` は `store` や `$i` を import せず、`accountId` / `host` / API client を constructor injection する
- `PreferencesManager` の constructor は cloud fetch しない。`engine.startSync()` は外側が明示的に呼ぶ
- `signout.ts` は accounts を import せず、AuthService が logout pipeline を呼ぶ方向へ逆転する
- migration は network を使わない。registry 上の旧データ移行は起動後の background job に分ける

## Preference resolution

基本の解決順:

```txt
Account override
  → Server/Device override
    → Profile base
      → Default
```

ただし device 軸は全 key で有効にせず、definition 側で `allowDeviceOverride` が許可された key だけ参加させる。

```ts
type PreferenceWriteTarget = 'profile' | 'server' | 'account';

interface PreferenceDefinitionRecord<Default, T = Default extends (...args: any) => infer R ? R : Default> {
	default: Default;
	writeTarget?: PreferenceWriteTarget;
	allowDeviceOverride?: boolean;
	mergeStrategy?: (a: T, b: T) => T;
}
```

旧定義との対応:

```ts
writeTarget = def.accountDependent
	? 'account'
	: def.serverDependent
		? 'server'
		: 'profile';
```

`commit()` の保存先:

| 条件 | 保存先 |
| --- | --- |
| `writeTarget: 'account'` | Account overlay |
| `writeTarget: 'server'` | Server overlay |
| それ以外 | Profile base |
| 明示 override が既にある | その override 層 |

## Backend registry extension

### 現行問題

- `i/registry/set` が read → update/insert で atomic ではない
- `(userId, domain, scope, key)` に unique 制約がない
- `updatedAt` は精度問題があり CAS に使いにくい
- `get-all` は key/value だけで metadata を返さない

### schema 変更

`registry_item` に revision と tombstone を追加する。

```sql
revision integer NOT NULL DEFAULT 1
deletedAt timestamp with time zone NULL
```

更新時:

```sql
revision = revision + 1
```

削除は物理削除せず、`deletedAt` を立てて value を消す tombstone にする。削除と再作成でも revision を増やし続けるため、削除前の `expectedRevision` を持つclientが再作成後の値を誤って上書きしない。

`key` / `scope` は長大になり得るため、raw textをbtree indexへ直接入れない。backendが計算する固定長SHA-256 hexを列に持つ。

```sql
keyHash varchar(64) NOT NULL
scopeHash varchar(64) NOT NULL
domainHash varchar(64) NULL
```

`scopeHash` は `JSON.stringify(scope)` と同じcanonical JSON array文字列をhashする。unique制約は `domain` nullableに対応するため、hash列へのpartial unique indexとする。

```sql
CREATE UNIQUE INDEX ... ON registry_item ("keyHash", "scopeHash", "userId")
WHERE domain IS NULL;

CREATE UNIQUE INDEX ... ON registry_item ("domainHash", "keyHash", "scopeHash", "userId")
WHERE domain IS NOT NULL;
```

既存重複行は自動mergeできないため、最新行を残し、削除分は `registry_item_pre_cas_dedupe` へ退避する。down migrationではtombstoneを残したまま削除扱いとし、退避行を復元してからbackup tableをdropする。

### `i/registry/set` 拡張

```ts
{
	key: string;
	scope: string[];
	value: unknown;
	domain?: string | null;
	expectedRevision?: number | null;
}
```

| expectedRevision | 意味 |
| --- | --- |
| 省略 | 従来通り無条件 upsert。旧 client 互換 |
| `null` | key が存在しない時だけ create |
| number | 現在 revision が一致する時だけ update |

response:

```ts
{
	revision: number;
	updatedAt: string;
}
```

conflict error:

```ts
{
	code: 'REGISTRY_CONFLICT',
	info: {
		current: null | {
			revision: number;
			updatedAt: string;
		}
	}
}
```

### bulk detail endpoint

新規 `i/registry/get-all-detail`:

```ts
// request
{
	scope: string[];
	domain?: string | null;
}

// response
{
	items: Array<{
		key: string;
		value: unknown;
		revision: number;
		updatedAt: string;
	}>;
}
```

### streaming

`registryUpdated` に `revision` / `updatedAt` を追加する。削除用に `registryRemoved` を追加する。

sync engine は event を変更通知として扱い、値は detail 取得で確認する。event payload を正本扱いしない。

## Registry layout

scope は現行の pattern `[a-zA-Z0-9_]+` に合わせる。

```ts
const PROFILE_SYNC_SCOPE = ['client', 'preferences', 'v2', 'profiles'];
const PROFILE_BACKUP_SCOPE = ['client', 'preferences', 'v2', 'backups'];
const KEY_SYNC_SCOPE = ['client', 'preferences', 'v2', 'keySync'];
```

### Profile replica

```txt
scope: client.preferences.v2.profiles
key:   <profileId>
```

### Key sync entry

subject をそのまま key にすると長くなるため、canonical subject の hash を key にする。

```txt
scope: client.preferences.v2.keySync
key:   ks1:<sha256(canonicalSubject)>
```

value:

```ts
interface KeySyncEnvelope {
	schemaVersion: 2;
	subject: SyncSubject;
	entry: ValueEntry;
	policy: {
		enabled: boolean;
		clock?: LogicalClock;
	};
}
```

## Sync protocol

### 基本原則

- server revision は replica の楽観ロック専用
- 値そのものの同時編集解決には使わない
- 値の勝敗は `ValueEntry.clock` / tombstone / mergeStrategy で決める
- registry は server 管理者から見えるため E2E 暗号化ではない
- token は絶対に入れない
- sensitive 指定の state は sync 対象外

### Profile sync state

```ts
interface ProfileSyncState {
	profileId: string;
	dirty: boolean;
	localRevision: number;
	lastSeenRemoteRevision?: number;
	lastSyncedContentHash?: string;
	lastSyncAt?: number;
	lastError?: string;
}
```

remote revision だけでは local に未 push 変更があるか分からないため、`dirty` / `localRevision` / content hash を持つ。

### Profile sync algorithm

```txt
1. get detail(profileId)
2. remote が無ければ local profile を expectedRevision:null で create
3. remote があれば entry ごとに local/remote merge
4. merged が local と違えば local へ適用
5. merged が remote と違えば expectedRevision:<remote.revision> で CAS write
6. conflict なら read 権限のある client は get-detail で現在値を取り直して再 merge
7. 上限回数まで retry、超えたら backoff
```

### Key sync initial reconcile

```txt
1. keySync scope を get-all-detail
2. local SyncManifest と突合
3. local のみ → remote へ push
4. remote のみ → subject/envelope を読み、必要なら local へ採用
5. 両方あり → policy と entry を merge
6. 変更があれば CAS write
```

remote-only entry は、remote policy が enabled なら新しい端末でも採用し、local manifest へ enabled で取り込む。ユーザーが無効化した場合は `policy.enabled=false` を remote に残し、entry 配布だけ止める。

### server capability

SyncLink 作成時に capability を probe する。

| capability | 挙動 |
| --- | --- |
| `supported` | Profile sync / Key sync を有効化できる |
| `unsupported` | manual backup/restore のみ |
| `unknown` | network/token 問題。後で retry |
| `detached` | token 失効。Profile 本体は残す |

CAS に未対応のサーバーでは degraded sync を行わない。read-modify-write fallback は「古い値で上書きする」問題を再引入するため採用しない。

## Backup / export / import

| 操作 | 内容 | 意味 |
| --- | --- | --- |
| cloud auto backup | logical document 別 | 壊れた時の復元用コピー |
| manual export | Profile + overlays + sync metadata の bundle 可 | 端末移行・配布用 |
| copy import | 新しい `profileId` を発行 | 別環境へ複製 |
| linked restore | 元の `profileId` を維持 | 既存 sync へ再接続 |
| account overlay export | デフォルトでは含めない | account 文脈を含むため |

manual export bundle の内部も、単純な 1 JSON ではなく document 種別を分ける。

```ts
interface PreferenceExportBundle {
	schemaVersion: 2;
	exportedAt: number;
	profile: PreferenceProfileDocument;
	overlays?: PreferenceOverlayDocument[];
	syncManifest?: SyncManifest;
	meta: {
		includeAccountOverlays: boolean;
		includeDeviceOverlays: boolean;
		sourceClientVersion?: string;
	};
}
```

## Migration

### v1 record の分解

| 旧 record | 新 document |
| --- | --- |
| key `accounts` | AuthBook へ移し、Preference から削除 |
| scope なし | active Profile の `baseValues` |
| `server` のみ | server overlay |
| `server + account` | account overlay |
| `device` | device overlay |
| `meta.sync` | 対応する `SyncSubject` の `SyncPolicyEntry.enabled=true` |
| 未知 key | 同じ slot にそのまま保持 |

### migration 疑似コード

```ts
function migratePreferencesV1(raw: PossiblyNonNormalizedPreferencesProfile): MigrationResult {
	const profile = createProfileDocument({
		id: raw.id || genId(),
		name: raw.name,
	});

	const overlays = new Map<string, PreferenceOverlayDocument>();
	const manifest = createEmptySyncManifest(profile.id);

	for (const [key, records] of Object.entries(raw.preferences)) {
		if (key === 'accounts') continue;

		for (const [scope, value, meta] of records) {
			const slot = slotFromLegacyScope(scope, profile.id);
			const entry: ValueEntry = { value };

			putEntry(profile, overlays, slot, key, entry);

			if (meta?.sync) {
				manifest.policies[serializeSubject({ key, slot })] = {
					enabled: true,
				};
			}
		}
	}

	return { profile, overlays: [...overlays.values()], manifest };
}
```

### Auth migration

1. localStorage `account` と旧 `prefer.s.accounts` から AuthBook 骨格を作る
2. 旧 Pizzax IndexedDB から `accountTokens` / `accountInfos` を読み、token/cache を merge
3. 初回は current account を localStorage `account` から引く。2回目以降は AuthBook を正本とし、legacy は欠損補完だけに使う
4. `invalid` の account には legacy token を再補完しない
5. current account が無効なら、有効な token を持つ account へ boot 時に fallback する。無ければ signed-out として起動する
6. v2 保存を検証するまでは旧データを消さない
7. 安定後に legacy keys を cleanup する

### migration 手順

1. v2 workspace があれば migration 済みとして通常起動
2. 無ければ legacy source を memory へ読む
3. v2 document 群を idempotent に書く
4. 読み返して必須 document を検証
5. workspace / migration marker を書いて完了
6. v1 はすぐ消さず、安定後に削除

migration は複数 tab 同時起動を考慮し、`navigator.locks` または meta store 上の lock で 1 tab だけが実行する。他 tab は完了を待つか、timeout 時に recovery へ進む。

network を使う migration は boot 中に行わない。server registry 上の旧データ import は起動後 background job にする。

## Logout / lifecycle

| データ | 単一 account logout | 全 account logout | 端末初期化 |
| --- | --- | --- | --- |
| 対象 account の Auth/token | 削除 | 削除 | 削除 |
| 対象 account の Account overlay | flush 後削除 | 削除 | 削除 |
| PreferenceProfile | 残る | 残る | 削除 |
| 非-sensitive DeviceState | 残る | 残る | 削除 |
| sensitive 指定 state | 削除可 | 削除 | 削除 |
| SyncLink | 残る | 残る | 削除 |

- logout は account 単位の lifecycle 操作
- 端末初期化は別 UX
- 最後の 1 account を logout しても Profile を消さない

## Security / privacy

- registry は server-side readable な transport であり、E2E 暗号化ではない
- token は registry / export bundle に入れない
- sensitive state は sync 対象外にする
- account overlay は原則その account の registry にのみ置く
- backup bundle import 時は、含まれる document 種別をユーザーへ表示する

## Upstream evidence

関連する upstream issue / PR:

- [#15787](https://github.com/misskey-dev/misskey/issues/15787): 複数アカウント migration の不整合
- [#15812](https://github.com/misskey-dev/misskey/issues/15812): migration / account 状態の不整合
- [#15828](https://github.com/misskey-dev/misskey/issues/15828): account 切替後に migration が走らない
- [#15884](https://github.com/misskey-dev/misskey/issues/15884): invalid token / boot stuck 系の問題
- [#5439](https://github.com/misskey-dev/misskey/issues/5439): IndexedDB 化と async 初期化の問題
- [#8506](https://github.com/misskey-dev/misskey/issues/8506): 元々の profile backup は manual / portable 寄り
- [#17946](https://github.com/misskey-dev/misskey/issues/17946): Service Worker と frontend の account storage 不一致
- [#17066](https://github.com/misskey-dev/misskey/issues/17066): logout 意味論
- [#17788](https://github.com/misskey-dev/misskey/issues/17788): preference profile sync
- [PR #17042](https://github.com/misskey-dev/misskey/pull/17042): account logout 時の局所削除
- [PR #17803](https://github.com/misskey-dev/misskey/pull/17803): modifiedAt / tombstone / merge / unknown key 保持
- [PR #18092](https://github.com/misskey-dev/misskey/pull/18092): SW 側 account lookup を Pizzax へ合わせる修正

PR #17803 の merge / tombstone / unknown key 保持は有用だが、所有権モデルは本設計のものを優先する。

## Implementation slices

1. **bootloader 分離**
   - `_boot_.ts` から feature module の static import を剥がす
   - migration / hydrate 後に `mainBoot` / `subBoot` を dynamic import
   - この時点では保存形式を変えず、初期化順だけ直す

2. **AuthBook 抽出**
   - token / accountInfo / current account / account 一覧を一元化
   - IndexedDB 正本にし、SW も同じ schema を読む
   - `prefer.s.accounts` への依存を段階的に潰す

3. **Preference v2 core**
   - Profile / Overlay / SyncManifest へ分解
   - memory-first、IndexedDB persisted write queue
   - UI/menu/cloud sync を core から外す

4. **sync engine 分離**
   - ProfileSyncEngine / KeySyncEngine を外付け化
   - constructor 副作用をなくし、app 起動後に `start()`
   - `SyncLink.owner` token で API を呼ぶ

5. **backend registry 拡張**
   - revision column
   - unique constraint / dedupe migration
   - CAS 付き set
   - bulk detail endpoint
   - streaming event metadata

6. **backup/export**
   - document 別 cloud backup
   - manual export は bundle 形式
   - copy import は新 `profileId`、linked restore だけ元 ID を維持

7. **logout / device reset**
   - logout pipeline を AuthBook 中心に組み直す
   - 全アカウント logout でも Profile / DeviceState は残す
   - 「端末初期化」を別 UX として独立させる

8. **Pizzax/state 整理**
   - `where` と `sensitive` を整理
   - 最終的には `clientState` store へ寄せる
   - 最初の rework では無理に全部移さない

## Resolved implementation choices

残り論点は実装用に次の方針で確定する。

1. 競合 UI の粒度
   - `mergeStrategy` と clock/tombstone で解決できるものは自動 merge する
   - 解決できない key だけユーザー確認を出す

2. migration 完了通知
   - 成功時は無音 migration とする
   - 失敗・一部欠損・rollback が必要な場合だけ recovery UI へ進める

3. server override の sync 範囲
   - `SyncSubject` に server host を含めるため、SyncLink owner と server host が違っても transport としては同期できる
   - 値の適用先はあくまで subject の server host に限定する

4. export bundle の account overlay
   - デフォルトでは含めない
   - 明示 opt-in 時だけ含める。token は常に含めない

5. clientState / Pizzax の移行範囲
   - token/session credential を sensitive とみなし sync/export 対象外にする
   - SW から必要なのは AuthBook account lookup のみとする
   - その他の Pizzax key は Preference v2 core 安定後に個別移行する
