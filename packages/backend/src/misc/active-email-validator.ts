/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Resolver, lookup } from 'node:dns/promises';
import net from 'node:net';
import { domainToASCII } from 'node:url';
import ipaddr from 'ipaddr.js';

export type ActiveEmailValidationReason =
	| 'format'
	| 'disposable'
	| 'mx'
	| 'smtp'
	| 'banned'
	| 'network';

export interface ActiveEmailValidationChecks {
	syntax: boolean;
	disposableDomain: boolean;
	disposableMx: boolean;
	privacyRelay: boolean;
	roleAccount: boolean;
	bannedMx: boolean;
	mxResolved: boolean;
	mxIpValid: boolean;
	dnsFailure: boolean;
	hasSpf?: boolean;
	hasDmarc?: boolean;
	smtpDeliverable?: boolean;
	smtpCatchAll?: boolean;
	smtpInconclusive?: boolean;
}

export interface ActiveEmailValidationResult {
	valid: boolean;
	reason: ActiveEmailValidationReason | null;
	detail?: string;
	normalizedDomain?: string;
	mxHosts?: string[];
	checks: ActiveEmailValidationChecks;
}

export interface MxRecordLike {
	exchange: string;
	priority: number;
}

export interface DnsClient {
	resolveMx(hostname: string): Promise<MxRecordLike[]>;
	resolve4(hostname: string): Promise<string[]>;
	resolve6(hostname: string): Promise<string[]>;
	resolveTxt(hostname: string): Promise<string[][]>;
}

export type ActiveEmailValidatorRuntimeOptions = Partial<Pick<ActiveEmailValidatorOptions,
	'blockPrivacyRelays' | 'allowImplicitMx' | 'requireSpfOrDmarc' | 'enableSmtpProbe' | 'smtpFailClosed' | 'rejectCatchAll' | 'smtpFromAddress'
>> & {
	allowlistDomains?: Iterable<string>;
};

export interface ActiveEmailValidatorOptions {
	/**
	 * 管理者設定の禁止ドメイン一覧（MXホスト名照合にも使用する）
	 */
	bannedHosts?: string[];
	/**
	 * ホスト名が禁止リストに一致するかを判定する関数（UtilityService.isBlockedHost 等）
	 */
	isBlockedHost?: (blockedHosts: string[], host: string) => boolean;
	/**
	 * 追加の捨てアドドメイン一覧
	 */
	extraDisposableDomains?: Iterable<string>;
	/**
	 * 捨てアド判定から除外する許可ドメイン一覧
	 */
	allowlistDomains?: Iterable<string>;
	/**
	 * プライバシーリレー（SimpleLogin, iCloud Hide My Email 等）もブロックするか
	 * デフォルト: false（正規ユーザーの誤検知を防ぐため）
	 */
	blockPrivacyRelays?: boolean;
	/**
	 * MX レコードが無い場合に A/AAAA レコードへの暗黙フォールバックを許可するか (RFC 5321)
	 * デフォルト: false（スパム・放置ドメイン対策として MX 必須を推奨）
	 */
	allowImplicitMx?: boolean;
	/**
	 * SPF または DMARC レコードのいずれかを必須にするか
	 * デフォルト: false（個人メールサーバーの誤検知を避けるため任意）
	 */
	requireSpfOrDmarc?: boolean;
	/**
	 * SMTP RCPT TO による実在確認を行うか（25番ポート疎通環境向け）
	 * デフォルト: false（日本の OP25B 環境ではタイムアウトするため）
	 */
	enableSmtpProbe?: boolean;
	/**
	 * SMTP プローブ時の EHLO ホスト名
	 */
	smtpHeloHost?: string;
	/**
	 * SMTP プローブ時の MAIL FROM アドレス
	 */
	smtpFromAddress?: string;
	/**
	 * SMTP 接続失敗・タイムアウト・4xx 時に拒否するか（false の場合は fail-open）
	 * デフォルト: false
	 */
	smtpFailClosed?: boolean;
	/**
	 * SMTP プローブ時に Catch-all ドメインを検出して拒否するか
	 * デフォルト: false
	 */
	rejectCatchAll?: boolean;
	/**
	 * DNS クエリごとのタイムアウト (ms)
	 * デフォルト: 5000
	 */
	dnsTimeoutMs?: number;
	/**
	 * SMTP プローブのタイムアウト (ms)
	 * デフォルト: 5000
	 */
	smtpTimeoutMs?: number;
	/**
	 * 検証する上位 MX ホストの最大数
	 * デフォルト: 3
	 */
	maxMxHostsToVerify?: number;
	/**
	 * 正常ドメインの DNS 検証結果キャッシュ TTL (ms)
	 * デフォルト: 10 分
	 */
	cacheTtlMs?: number;
	/**
	 * 失敗ドメインの DNS 検証結果キャッシュ TTL (ms)
	 * デフォルト: 2 分
	 */
	negativeCacheTtlMs?: number;
	/**
	 * インメモリキャッシュの最大エントリ数
	 * デフォルト: 2048
	 */
	maxCacheEntries?: number;
	/**
	 * リモートの捨てアドドメインリストを取得する URL 一覧
	 * 空配列を渡すとリモート取得を無効化
	 */
	remoteDisposableListUrls?: string[];
	/**
	 * リモート捨てアドリストの再取得間隔 (ms)
	 * デフォルト: 12 時間
	 */
	remoteListRefreshIntervalMs?: number;
	/**
	 * リモートリスト取得用の HTTP フェッチャ（Misskey の HttpRequestService ラッパー等を注入可能）
	 */
	fetchText?: (url: string, timeoutMs: number) => Promise<string>;
	/**
	 * テスト用の DNS クライアント差し替え
	 */
	dnsClient?: DnsClient;
	/**
	 * テスト用の SMTP プローブ差し替え
	 */
	smtpProbe?: (mxHost: string, email: string, opts: SmtpProbeOptions) => Promise<SmtpProbeResult>;
	/**
	 * ログ出力用コールバック
	 */
	onLog?: (level: 'debug' | 'warn', message: string) => void;
}

export interface SmtpProbeOptions {
	heloHost: string;
	fromAddress: string;
	timeoutMs: number;
	checkCatchAll: boolean;
}

export interface SmtpProbeResult {
	status: 'valid' | 'rejected' | 'inconclusive';
	catchAll?: boolean;
	detail?: string;
	/**
	 * inconclusive の原因。transport は接続・名前解決系で代替 MX を試せるが、
	 * response は SMTP 応答済みなので、その応答を上位 MX の判定として扱う
	 */
	inconclusiveCause?: 'transport' | 'response';
}

/**
 * RFC 2606 / RFC 6761 / RFC 7686 等で予約された一般メール不可の TLD・ドメイン
 */
const RESERVED_TLDS = new Set([
	'localhost',
	'local',
	'localdomain',
	'internal',
	'invalid',
	'test',
	'example',
	'arpa',
	'onion',
	'lan',
	'home',
	'corp',
	'intranet',
]);

const RESERVED_DOMAINS = new Set([
	'example.com',
	'example.net',
	'example.org',
	'example.edu',
	'home.arpa',
]);

/**
 * 制御文字・ゼロ幅文字・双方向制御文字などの不正文字
 */
// eslint-disable-next-line no-control-regex
const FORBIDDEN_CHARS_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/;

/**
 * ローカル部（RFC 5322 dot-atom）: クォート文字列や空白を許さない厳格版
 */
const LOCAL_PART_RE = /^[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;

/**
 * DNS ラベル (LDH rule)
 */
const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * リモート取得に失敗した場合でも最低限カバーする代表的な捨てアドドメイン
 */
export const BUILTIN_DISPOSABLE_DOMAINS: readonly string[] = [
	'10minutemail.com',
	'10minutemail.net',
	'1secmail.com',
	'1secmail.net',
	'1secmail.org',
	'20minutemail.com',
	'33mail.com',
	'boun.cr',
	'burnermail.io',
	'byom.de',
	'crazymailing.com',
	'discard.email',
	'dispostable.com',
	'dropmail.me',
	'emailondeck.com',
	'fakeinbox.com',
	'fakemail.net',
	'getairmail.com',
	'getnada.com',
	'guerrillamail.biz',
	'guerrillamail.com',
	'guerrillamail.de',
	'guerrillamail.info',
	'guerrillamail.net',
	'guerrillamail.org',
	'guerrillamailblock.com',
	'harakirimail.com',
	'inboxkitten.com',
	'instantemailaddress.com',
	'jetable.org',
	'mail-temporaire.fr',
	'mail.gw',
	'mail.tm',
	'mailcatch.com',
	'maildrop.cc',
	'mailinator.com',
	'mailinator.net',
	'mailnesia.com',
	'mailnull.com',
	'mailsac.com',
	'meltmail.com',
	'mintemail.com',
	'moakt.cc',
	'moakt.co',
	'moakt.com',
	'moakt.ws',
	'mohmal.com',
	'mytemp.email',
	'nada.email',
	'nada.ltd',
	'nowmymail.com',
	'pokemail.net',
	'put2.net',
	'sharklasers.com',
	'spam4.me',
	'spambox.us',
	'spamgourmet.com',
	'spamherelots.com',
	'sute.jp',
	'temp-mail.io',
	'temp-mail.org',
	'tempail.com',
	'tempinbox.com',
	'tempmail.de',
	'tempmail.net',
	'tempmail.plus',
	'tempmailaddress.com',
	'tempmailo.com',
	'tempr.email',
	'throwawaymail.com',
	'tmail.ws',
	'tmpmail.net',
	'tmpmail.org',
	'trash-mail.com',
	'trashmail.at',
	'trashmail.com',
	'trashmail.de',
	'trashmail.me',
	'trashmail.net',
	'trashmail.org',
	'wegwerfmail.de',
	'wegwerfmail.net',
	'wegwerfmail.org',
	'yopmail.com',
	'yopmail.fr',
	'yopmail.net',
];

/**
 * 捨てアド業者が大量の使い捨てドメインで共有している MX ホストのサフィックス
 * 独自ドメインを次々ローテーションする捨てアド対策として非常に有効
 */
export const BUILTIN_DISPOSABLE_MX_DOMAINS: readonly string[] = [
	'1secmail.com',
	'discard.email',
	'dropmail.me',
	'emailondeck.com',
	'erine.email',
	'getnada.com',
	'guerrillamail.com',
	'guerrillamailblock.com',
	'harakirimail.com',
	'inboxkitten.com',
	'mail.gw',
	'mail.tm',
	'mailcatch.com',
	'maildrop.cc',
	'mailinator.com',
	'mailnesia.com',
	'mailsac.com',
	'moakt.com',
	'mohmal.com',
	'nada.email',
	'sharklasers.com',
	'sute.jp',
	'temp-mail.io',
	'temp-mail.org',
	'tempmail.plus',
	'tempmailo.com',
	'tempr.email',
	'tmpmail.org',
	'trashmail.com',
	'yopmail.com',
];

/**
 * プライバシーリレー／エイリアスサービス（デフォルトではブロックしない）
 * blockPrivacyRelays: true のときのみドメイン・MX 両面でブロック対象になる
 */
export const PRIVACY_RELAY_DOMAINS: readonly string[] = [
	'addy.io',
	'anonaddy.com',
	'anonaddy.me',
	'duck.com',
	'mozmail.com',
	'passinbox.com',
	'passmail.com',
	'passmail.net',
	'privaterelay.appleid.com',
	'relay.firefox.com',
	'simplelogin.co',
	'simplelogin.com',
	'simplelogin.fr',
	'simplelogin.io',
	'slmail.me',
];

export const ROLE_ACCOUNT_LOCAL_PARTS: readonly string[] = [
	'abuse',
	'admin',
	'administrator',
	'contact',
	'help',
	'hostmaster',
	'info',
	'mail',
	'no-reply',
	'noreply',
	'postmaster',
	'root',
	'security',
	'support',
	'webmaster',
];

export const DEFAULT_REMOTE_DISPOSABLE_LIST_URLS: readonly string[] = [
	'https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf',
];

interface DomainDnsCacheEntry {
	expiresAt: number;
	mxHosts: string[];
	mxResolved: boolean;
	mxIpValid: boolean;
	disposableMx: boolean;
	privacyRelayMx: boolean;
	dnsFailure: boolean;
	spfDmarcDnsFailure?: boolean;
	hasSpf?: boolean;
	hasDmarc?: boolean;
	failureReason?: ActiveEmailValidationReason;
	failureDetail?: string;
}

export function normalizeHostname(host: string): string {
	return host.trim().toLowerCase().replace(/\.+$/, '');
}

/**
 * ドメイン自身および親ドメインへ遡って Set に含まれるか判定する
 * 例: "a.b.mailinator.com" -> "a.b.mailinator.com", "b.mailinator.com", "mailinator.com"
 */
export function matchesDomainSet(hostname: string, domainSet: ReadonlySet<string>): boolean {
	const normalized = normalizeHostname(hostname);
	if (!normalized) return false;
	if (domainSet.has(normalized)) return true;

	let idx = normalized.indexOf('.');
	while (idx !== -1) {
		const parent = normalized.slice(idx + 1);
		if (!parent.includes('.')) break; // TLD 単独では一致させない
		if (domainSet.has(parent)) return true;
		idx = normalized.indexOf('.', idx + 1);
	}
	return false;
}

function defaultIsBlockedHost(blockedHosts: string[], host: string): boolean {
	const normalizedHost = normalizeHostname(host);
	if (!normalizedHost) return false;
	return blockedHosts.some(entry => {
		const normalizedEntry = normalizeHostname(entry);
		return normalizedEntry.length > 0 && (
			normalizedHost === normalizedEntry || normalizedHost.endsWith(`.${normalizedEntry}`)
		);
	});
}

function isPublicRoutableIp(ip: string): boolean {
	try {
		const parsed = ipaddr.parse(ip);
		const normalized = parsed.kind() === 'ipv6' && (parsed as ipaddr.IPv6).isIPv4MappedAddress()
			? (parsed as ipaddr.IPv6).toIPv4Address()
			: parsed;
		return normalized.range() === 'unicast';
	} catch {
		return false;
	}
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			promise,
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
				timer.unref?.();
			}),
		]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}

function createDefaultDnsClient(timeoutMs: number): DnsClient {
	const resolver = new Resolver({ timeout: timeoutMs, tries: 2 });
	return {
		resolveMx: hostname => withTimeout(resolver.resolveMx(hostname), timeoutMs, `resolveMx(${hostname})`),
		resolve4: hostname => withTimeout(resolver.resolve4(hostname), timeoutMs, `resolve4(${hostname})`),
		resolve6: hostname => withTimeout(resolver.resolve6(hostname), timeoutMs, `resolve6(${hostname})`),
		resolveTxt: hostname => withTimeout(resolver.resolveTxt(hostname), timeoutMs, `resolveTxt(${hostname})`),
	};
}

async function defaultFetchText(url: string, timeoutMs: number): Promise<string> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	timer.unref?.();
	try {
		const res = await fetch(url, {
			method: 'GET',
			signal: controller.signal,
			headers: { Accept: 'text/plain' },
		});
		if (!res.ok) {
			throw new Error(`HTTP ${res.status} fetching ${url}`);
		}
		return await res.text();
	} finally {
		clearTimeout(timer);
	}
}

/**
 * RCPT の 5xx が「宛先不存在」と確定できる場合だけ true を返す。
 * 5.7.x 系の送信元ポリシー拒否や短文の 550 は判定不能へ倒す。
 */
export function isDefinitiveSmtpRecipientRejection(code: number, line: string): boolean {
	if (![550, 551, 553, 554].includes(code)) return false;

	const enhancedStatus = /^\s*(?:\d{3}\s+)?5\.(\d+)\.(\d+)(?=\s|$)/.exec(line);
	if (enhancedStatus) {
		// 宛先不存在を示す 5.1.x だけを確定扱いし、5.1.7/5.1.8 の送信元アドレス系とは混同しない
		return enhancedStatus[1] === '1' && ['1', '3', '6', '10'].includes(enhancedStatus[2]);
	}

	const recipientAbsence = /user unknown|unknown user|no such user|no such mailbox|mailbox unavailable|unknown recipient|invalid recipient|recipient unknown|recipient not found|user not found|mailbox not found|no such recipient|addressee unknown/i.exec(line);
	if (!recipientAbsence) return false;

	// 送信元側の明示がある場合は確定しない。宛先アドレスやドメインの引用は
	// 先にマスクし、sender を含む local-part / domain を送信元マーカーにしない
	const withoutRecipientReferences = line
		.replace(/[^\s<>:]+@[^\s<>:]+/g, '<email>')
		.replace(/(^|[^A-Z0-9_])@[A-Z0-9][A-Z0-9.-]*/gi, '$1<domain>');
	return !/\bsender\b|\bmail\s+from\b|\bfrom\s+address\b/i.test(withoutRecipientReferences);
}

/**
 * SMTP バナー段階の 421 は宛先照会前のサービス停止なので代替 MX を試せる。
 * それ以外のバナー応答は SMTP 応答済みの判定不能として扱う
 */
export function smtpBannerInconclusiveCause(code: number): 'transport' | 'response' {
	return code === 421 ? 'transport' : 'response';
}

/**
 * 25 番ポートへの軽量・安全な SMTP RCPT TO プローブ
 * Greylisting (4xx) や接続遮断 (OP25B) は inconclusive として返し、誤検知を防ぐ
 */
export async function defaultSmtpProbe(
	mxHost: string,
	email: string,
	opts: SmtpProbeOptions,
): Promise<SmtpProbeResult> {
	let targetAddress: string;
	try {
		const addresses = await withTimeout(
			lookup(mxHost, { all: true, verbatim: true }),
			opts.timeoutMs,
			`lookup(${mxHost})`,
		);
		const target = addresses.find(address => isPublicRoutableIp(address.address));
		if (!target) {
			return { status: 'inconclusive', detail: 'SMTP host does not resolve to a public IP address', inconclusiveCause: 'transport' };
		}
		targetAddress = target.address;
	} catch (err) {
		return { status: 'inconclusive', detail: `SMTP host lookup failed: ${(err as Error).message}`, inconclusiveCause: 'transport' };
	}

	return await new Promise<SmtpProbeResult>(resolve => {
		let settled = false;
		const finish = (result: SmtpProbeResult) => {
			if (settled) return;
			settled = true;
			clearTimeout(overallTimer);
			socket.destroy();
			resolve(result);
		};

		const overallTimer = setTimeout(() => {
			finish({ status: 'inconclusive', detail: 'SMTP probe exceeded total time limit', inconclusiveCause: 'transport' });
		}, opts.timeoutMs);
		overallTimer.unref?.();

		const socket = net.createConnection({ host: targetAddress, port: 25 });
		socket.setTimeout(opts.timeoutMs);

		// DNS 検証後の再解決でプライベートアドレスへ差し替えられた場合でもコマンドを送らない
		socket.on('connect', () => {
			const remoteAddress = socket.remoteAddress;
			if (remoteAddress == null || !isPublicRoutableIp(remoteAddress)) {
				finish({ status: 'inconclusive', detail: `SMTP remote address is not public: ${remoteAddress ?? 'unknown'}`, inconclusiveCause: 'transport' });
			}
		});

		let buffer = '';
		let step: 'banner' | 'ehlo' | 'mailFrom' | 'rcptTo' | 'catchAll' = 'banner';

		const sendCmd = (cmd: string) => {
			if (!socket.destroyed) {
				socket.write(`${cmd}\r\n`);
			}
		};

		const handleResponse = (code: number, line: string) => {
			if (step === 'banner') {
				if (code >= 200 && code < 300) {
					step = 'ehlo';
					sendCmd(`EHLO ${opts.heloHost}`);
				} else {
					finish({ status: 'inconclusive', detail: `SMTP banner ${code}: ${line}`, inconclusiveCause: smtpBannerInconclusiveCause(code) });
				}
				return;
			}

			if (step === 'ehlo') {
				if (code >= 200 && code < 300) {
					step = 'mailFrom';
					sendCmd(`MAIL FROM:<${opts.fromAddress}>`);
				} else {
					finish({ status: 'inconclusive', detail: `EHLO failed ${code}`, inconclusiveCause: 'response' });
				}
				return;
			}

			if (step === 'mailFrom') {
				if (code >= 200 && code < 300) {
					step = 'rcptTo';
					sendCmd(`RCPT TO:<${email}>`);
				} else {
					finish({ status: 'inconclusive', detail: `MAIL FROM failed ${code}`, inconclusiveCause: 'response' });
				}
				return;
			}

			if (step === 'rcptTo') {
				if (code >= 200 && code < 300) {
					if (opts.checkCatchAll) {
						step = 'catchAll';
						const domain = email.slice(email.lastIndexOf('@') + 1);
						const probeLocal = `nonexistent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
						sendCmd(`RCPT TO:<${probeLocal}@${domain}>`);
					} else {
						sendCmd('QUIT');
						finish({ status: 'valid', catchAll: false });
					}
				} else if (isDefinitiveSmtpRecipientRejection(code, line)) {
					sendCmd('QUIT');
					finish({ status: 'rejected', detail: `RCPT TO rejected (${code}): ${line}` });
				} else {
					// 4xx (greylisting / rate limit) や送信元ポリシー系の 5xx は誤検知を避けるため inconclusive
					sendCmd('QUIT');
					finish({ status: 'inconclusive', detail: `RCPT TO inconclusive (${code}): ${line}`, inconclusiveCause: 'response' });
				}
				return;
			}

			if (step === 'catchAll') {
				sendCmd('QUIT');
				if (code >= 200 && code < 300) {
					finish({ status: 'valid', catchAll: true });
				} else if (isDefinitiveSmtpRecipientRejection(code, line)) {
					finish({ status: 'valid', catchAll: false });
				} else {
					finish({ status: 'inconclusive', detail: `Catch-all probe inconclusive (${code}): ${line}`, inconclusiveCause: 'response' });
				}
			}
		};

		socket.on('data', chunk => {
			buffer += chunk.toString('utf8');
			if (buffer.length > 16 * 1024) {
				finish({ status: 'inconclusive', detail: 'SMTP response exceeded size limit', inconclusiveCause: 'response' });
				return;
			}
			const lines = buffer.split(/\r?\n/);
			buffer = lines.pop() ?? '';

			for (const line of lines) {
				if (!line) continue;
				// 複数行レスポンス (例: 250-PIPELINING) は最終行 (250 ...) まで待つ
				const match = /^(\d{3})([ -])(.*)$/.exec(line);
				if (!match) continue;
				if (match[2] === ' ') {
					handleResponse(Number(match[1]), match[3]);
					if (settled) return;
				}
			}
		});

		socket.on('timeout', () => {
			finish({ status: 'inconclusive', detail: 'SMTP connection timed out', inconclusiveCause: 'transport' });
		});

		socket.on('error', err => {
			finish({ status: 'inconclusive', detail: `SMTP error: ${err.message}`, inconclusiveCause: 'transport' });
		});

		socket.on('end', () => {
			finish({ status: 'inconclusive', detail: 'SMTP connection closed prematurely', inconclusiveCause: 'transport' });
		});
	});
}

export class ActiveEmailValidator {
	private readonly options: {
		bannedHosts: string[];
		isBlockedHost: (blockedHosts: string[], host: string) => boolean;
		blockPrivacyRelays: boolean;
		allowImplicitMx: boolean;
		requireSpfOrDmarc: boolean;
		enableSmtpProbe: boolean;
		smtpHeloHost: string;
		smtpFromAddress: string;
		smtpFailClosed: boolean;
		rejectCatchAll: boolean;
		dnsTimeoutMs: number;
		smtpTimeoutMs: number;
		maxMxHostsToVerify: number;
		cacheTtlMs: number;
		negativeCacheTtlMs: number;
		maxCacheEntries: number;
		remoteDisposableListUrls: string[];
		remoteListRefreshIntervalMs: number;
		fetchText: (url: string, timeoutMs: number) => Promise<string>;
		dnsClient: DnsClient;
		smtpProbe: (mxHost: string, email: string, opts: SmtpProbeOptions) => Promise<SmtpProbeResult>;
		onLog?: (level: 'debug' | 'warn', message: string) => void;
	};

	private readonly staticDisposableDomains: Set<string>;
	private readonly disposableMxDomains: Set<string>;
	private readonly privacyRelayDomains: Set<string>;
	private readonly allowlistDomains: Set<string>;

	private remoteDisposableDomains: Set<string> = new Set();
	private remoteListLastFetchedAt = 0;
	private remoteListNextRetryAt = 0;
	private remoteListFetchInFlight: Promise<void> | null = null;

	private readonly dnsCache = new Map<string, DomainDnsCacheEntry>();

	constructor(options: ActiveEmailValidatorOptions = {}) {
		const dnsTimeoutMs = options.dnsTimeoutMs ?? 5000;
		this.options = {
			bannedHosts: options.bannedHosts ?? [],
			isBlockedHost: options.isBlockedHost ?? defaultIsBlockedHost,
			blockPrivacyRelays: options.blockPrivacyRelays ?? false,
			allowImplicitMx: options.allowImplicitMx ?? false,
			requireSpfOrDmarc: options.requireSpfOrDmarc ?? false,
			enableSmtpProbe: options.enableSmtpProbe ?? false,
			smtpHeloHost: options.smtpHeloHost ?? 'localhost',
			smtpFromAddress: options.smtpFromAddress ?? 'noreply@localhost',
			smtpFailClosed: options.smtpFailClosed ?? false,
			rejectCatchAll: options.rejectCatchAll ?? false,
			dnsTimeoutMs,
			smtpTimeoutMs: options.smtpTimeoutMs ?? 5000,
			maxMxHostsToVerify: options.maxMxHostsToVerify ?? 3,
			cacheTtlMs: options.cacheTtlMs ?? 10 * 60 * 1000,
			negativeCacheTtlMs: options.negativeCacheTtlMs ?? 2 * 60 * 1000,
			maxCacheEntries: options.maxCacheEntries ?? 2048,
			remoteDisposableListUrls: options.remoteDisposableListUrls ?? [...DEFAULT_REMOTE_DISPOSABLE_LIST_URLS],
			remoteListRefreshIntervalMs: options.remoteListRefreshIntervalMs ?? 12 * 60 * 60 * 1000,
			fetchText: options.fetchText ?? defaultFetchText,
			dnsClient: options.dnsClient ?? createDefaultDnsClient(dnsTimeoutMs),
			smtpProbe: options.smtpProbe ?? defaultSmtpProbe,
			onLog: options.onLog,
		};

		this.staticDisposableDomains = new Set(BUILTIN_DISPOSABLE_DOMAINS);
		if (options.extraDisposableDomains) {
			for (const d of options.extraDisposableDomains) {
				const normalized = normalizeHostname(d);
				if (normalized) this.staticDisposableDomains.add(normalized);
			}
		}

		this.disposableMxDomains = new Set(BUILTIN_DISPOSABLE_MX_DOMAINS);
		this.privacyRelayDomains = new Set(PRIVACY_RELAY_DOMAINS);
		this.allowlistDomains = new Set();
		if (options.allowlistDomains) {
			for (const d of options.allowlistDomains) {
				const normalized = normalizeHostname(d);
				if (normalized) this.allowlistDomains.add(normalized);
			}
		}
	}

	/**
	 * リモートの捨てアドブロックリストを必要に応じてバックグラウンド/初回更新する
	 */
	public async refreshRemoteDisposableLists(force = false): Promise<void> {
		if (this.options.remoteDisposableListUrls.length === 0) return;

		const now = Date.now();
		if (!force && now - this.remoteListLastFetchedAt < this.options.remoteListRefreshIntervalMs) {
			return;
		}
		if (!force && now < this.remoteListNextRetryAt) {
			return;
		}
		if (this.remoteListFetchInFlight) {
			return this.remoteListFetchInFlight;
		}

		this.remoteListFetchInFlight = (async () => {
			const merged = new Set<string>();
			let succeededAny = false;

			await Promise.all(
				this.options.remoteDisposableListUrls.map(async url => {
					try {
						const body = await this.options.fetchText(url, 8000);
						for (const rawLine of body.split(/\r?\n/)) {
							const line = rawLine.trim().toLowerCase();
							if (!line || line.startsWith('#') || line.startsWith('//')) continue;
							const cleaned = normalizeHostname(line);
							if (cleaned.includes('.')) {
								merged.add(cleaned);
							}
						}
						succeededAny = true;
					} catch (err) {
						this.options.onLog?.('warn', `Failed to fetch disposable list from ${url}: ${(err as Error).message}`);
					}
				}),
			);

			if (succeededAny && merged.size > 0) {
				this.remoteDisposableDomains = merged;
				this.remoteListLastFetchedAt = Date.now();
				this.remoteListNextRetryAt = 0;
				this.options.onLog?.('debug', `Loaded ${merged.size} disposable email domains from remote list(s).`);
			} else {
				// 失敗直後の連続リトライを防ぐ。lastFetchedAt は成功時刻だけを表す
				this.remoteListNextRetryAt = Date.now() + 5 * 60 * 1000;
			}
		})().finally(() => {
			this.remoteListFetchInFlight = null;
		});

		return this.remoteListFetchInFlight;
	}

	public clearCache(): void {
		this.dnsCache.clear();
	}

	public getStatus(): {
		remoteDisposableList: {
			urls: string[];
			entries: number;
			lastFetchedAt: string | null;
			refreshing: boolean;
		};
		dnsCache: {
			entries: number;
			maxEntries: number;
		};
	} {
		return {
			remoteDisposableList: {
				urls: [...this.options.remoteDisposableListUrls],
				entries: this.remoteDisposableDomains.size,
				lastFetchedAt: this.remoteListLastFetchedAt > 0 ? new Date(this.remoteListLastFetchedAt).toISOString() : null,
				refreshing: this.remoteListFetchInFlight != null,
			},
			dnsCache: {
				entries: this.dnsCache.size,
				maxEntries: this.options.maxCacheEntries,
			},
		};
	}

	/**
	 * Layer 1: 厳格な構文・エンコーディング・予約ドメイン検証
	 */
	public parseAndValidateSyntax(rawEmail: string): {
		valid: boolean;
		local?: string;
		domain?: string;
		detail?: string;
	} {
		if (typeof rawEmail !== 'string' || rawEmail.length === 0) {
			return { valid: false, detail: 'Email is empty' };
		}
		if (rawEmail !== rawEmail.trim()) {
			return { valid: false, detail: 'Email contains leading or trailing whitespace' };
		}
		if (FORBIDDEN_CHARS_RE.test(rawEmail)) {
			return { valid: false, detail: 'Email contains forbidden control or invisible characters' };
		}
		if (rawEmail.length > 254) {
			return { valid: false, detail: 'Email exceeds RFC 5321 maximum length (254)' };
		}

		const firstAt = rawEmail.indexOf('@');
		const lastAt = rawEmail.lastIndexOf('@');
		if (firstAt <= 0 || firstAt !== lastAt || lastAt === rawEmail.length - 1) {
			return { valid: false, detail: 'Email must contain exactly one @ with non-empty local and domain parts' };
		}

		const local = rawEmail.slice(0, firstAt);
		const rawDomain = rawEmail.slice(firstAt + 1);

		if (local.length > 64) {
			return { valid: false, detail: 'Local part exceeds 64 characters' };
		}
		if (!LOCAL_PART_RE.test(local)) {
			return { valid: false, detail: 'Local part contains invalid syntax or characters' };
		}

		// IP リテラル ([1.2.3.4]) は拒否
		if (rawDomain.startsWith('[') || rawDomain.endsWith(']')) {
			return { valid: false, detail: 'IP literal domains are not allowed' };
		}

		// 末尾ドット (FQDN 表記 user@example.com.) はバイパス防止のため拒否
		if (rawDomain.endsWith('.')) {
			return { valid: false, detail: 'Trailing dot in domain is not allowed' };
		}

		const asciiDomain = domainToASCII(rawDomain.toLowerCase());
		if (!asciiDomain || asciiDomain.length > 253) {
			return { valid: false, detail: 'Domain failed IDN ASCII conversion or exceeds 253 characters' };
		}

		const labels = asciiDomain.split('.');
		if (labels.length < 2) {
			return { valid: false, detail: 'Domain must contain at least one dot' };
		}

		for (const label of labels) {
			if (!DNS_LABEL_RE.test(label)) {
				return { valid: false, detail: `Invalid DNS label: ${label}` };
			}
		}

		const tld = labels[labels.length - 1];
		if (/^\d+$/.test(tld) || tld.length < 2) {
			return { valid: false, detail: `Invalid TLD: ${tld}` };
		}
		if (RESERVED_TLDS.has(tld) || RESERVED_DOMAINS.has(asciiDomain)) {
			return { valid: false, detail: `Reserved domain or TLD: ${asciiDomain}` };
		}

		return { valid: true, local, domain: asciiDomain };
	}

	private isDisposableDomain(domain: string, allowlistDomains: ReadonlySet<string> = this.allowlistDomains): boolean {
		if (matchesDomainSet(domain, allowlistDomains)) return false;
		return (
			matchesDomainSet(domain, this.staticDisposableDomains)
			|| matchesDomainSet(domain, this.remoteDisposableDomains)
		);
	}

	private isDisposableMxHost(mxHost: string, allowlistDomains: ReadonlySet<string> = this.allowlistDomains): boolean {
		if (matchesDomainSet(mxHost, allowlistDomains)) return false;
		return (
			matchesDomainSet(mxHost, this.disposableMxDomains)
			|| matchesDomainSet(mxHost, this.staticDisposableDomains)
			|| matchesDomainSet(mxHost, this.remoteDisposableDomains)
		);
	}

	private isPrivacyRelay(hostname: string, allowlistDomains: ReadonlySet<string> = this.allowlistDomains): boolean {
		if (matchesDomainSet(hostname, allowlistDomains)) return false;
		return matchesDomainSet(hostname, this.privacyRelayDomains);
	}

	private getCachedDns(domain: string): DomainDnsCacheEntry | null {
		const entry = this.dnsCache.get(domain);
		if (!entry) return null;
		if (Date.now() > entry.expiresAt) {
			this.dnsCache.delete(domain);
			return null;
		}
		// LRU 更新
		this.dnsCache.delete(domain);
		this.dnsCache.set(domain, entry);
		return entry;
	}

	private setCachedDns(domain: string, entry: DomainDnsCacheEntry): void {
		if (this.dnsCache.size >= this.options.maxCacheEntries) {
			const oldestKey = this.dnsCache.keys().next().value;
			if (oldestKey !== undefined) {
				this.dnsCache.delete(oldestKey);
			}
		}
		this.dnsCache.set(domain, entry);
	}

	private async resolveHostIps(hostname: string): Promise<{ ips: string[]; dnsFailure: boolean }> {
		const [v4, v6] = await Promise.allSettled([
			this.options.dnsClient.resolve4(hostname),
			this.options.dnsClient.resolve6(hostname),
		]);
		const ips: string[] = [];
		let dnsFailure = false;
		for (const result of [v4, v6]) {
			if (result.status === 'fulfilled') {
				ips.push(...result.value);
			} else {
				const code = (result.reason as NodeJS.ErrnoException)?.code;
				if (code !== 'ENODATA' && code !== 'ENOTFOUND') {
					dnsFailure = true;
				}
			}
		}
		return { ips, dnsFailure };
	}

	private async checkSpfAndDmarc(domain: string): Promise<{ hasSpf: boolean; hasDmarc: boolean; dnsFailure: boolean }> {
		const [rootTxt, dmarcTxt] = await Promise.allSettled([
			this.options.dnsClient.resolveTxt(domain),
			this.options.dnsClient.resolveTxt(`_dmarc.${domain}`),
		]);

		const hasSpf = rootTxt.status === 'fulfilled'
			&& rootTxt.value.some(chunks => /^v=spf1(\s|$)/i.test(chunks.join('').trim()));

		const hasDmarc = dmarcTxt.status === 'fulfilled'
			&& dmarcTxt.value.some(chunks => /^v=dmarc1(\s|;|$)/i.test(chunks.join('').trim()));

		const dnsFailure = [rootTxt, dmarcTxt].some(result => {
			if (result.status !== 'rejected') return false;
			const code = (result.reason as NodeJS.ErrnoException)?.code;
			return code !== 'ENODATA' && code !== 'ENOTFOUND';
		});

		return { hasSpf, hasDmarc, dnsFailure };
	}

	private async resolveAndInspectDomainDns(domain: string, options: typeof this.options, allowlistDomains: ReadonlySet<string>): Promise<DomainDnsCacheEntry> {
		const allowlistKey = [...allowlistDomains].sort().join(',');
		const cacheKey = `${domain}|implicit:${options.allowImplicitMx ? 1 : 0}|auth:${options.requireSpfOrDmarc ? 1 : 0}|allow:${allowlistKey}`;
		const cached = this.getCachedDns(cacheKey);
		if (cached) {
			// DNS 結果はキャッシュしても、外部リスト更新で変わる MX 分類だけは毎回現在のリストで評価する
			const emailDomainAllowlisted = matchesDomainSet(domain, allowlistDomains);
			return {
				...cached,
				disposableMx: !emailDomainAllowlisted && cached.mxHosts.some(host => this.isDisposableMxHost(host, allowlistDomains)),
				privacyRelayMx: !emailDomainAllowlisted && cached.mxHosts.some(host => this.isPrivacyRelay(host, allowlistDomains)),
			};
		}

		const now = Date.now();
		let mxHosts: string[] = [];
		let dnsFailure = false;

		try {
			const records = await options.dnsClient.resolveMx(domain);
			const sorted = [...records].sort((a, b) => a.priority - b.priority);

			// RFC 7505 Null MX: exchange が空または "." のレコードが存在する場合はメール受信不可
			if (sorted.length > 0 && sorted.every(r => normalizeHostname(r.exchange) === '')) {
				const entry: DomainDnsCacheEntry = {
					expiresAt: now + options.negativeCacheTtlMs,
					mxHosts: [],
					mxResolved: false,
					mxIpValid: false,
					disposableMx: false,
					privacyRelayMx: false,
					dnsFailure: false,
					failureReason: 'mx',
					failureDetail: 'Domain publishes a Null MX record (RFC 7505)',
				};
				this.setCachedDns(cacheKey, entry);
				return entry;
			}

			mxHosts = sorted
				.map(r => normalizeHostname(r.exchange))
				.filter(h => h.length > 0);
		} catch (err) {
			const code = (err as NodeJS.ErrnoException)?.code;
			if (code !== 'ENODATA' && code !== 'ENOTFOUND') {
				dnsFailure = true;
				options.onLog?.('debug', `MX lookup failed for ${domain}: ${(err as Error).message}`);
			}
			mxHosts = [];
		}

		// MX が無い場合の暗黙 A/AAAA フォールバック (オプション)。MX 解決自体の障害時は no-MX と区別する
		if (mxHosts.length === 0 && !dnsFailure && options.allowImplicitMx) {
			const fallback = await this.resolveHostIps(domain);
			if (fallback.ips.some(isPublicRoutableIp)) {
				mxHosts = [domain];
			} else if (fallback.dnsFailure) {
				dnsFailure = true;
			}
		}

		if (mxHosts.length === 0 && dnsFailure) {
			const entry: DomainDnsCacheEntry = {
				expiresAt: now + options.negativeCacheTtlMs,
				mxHosts: [],
				mxResolved: false,
				mxIpValid: false,
				disposableMx: false,
				privacyRelayMx: false,
				dnsFailure: true,
			};
			this.setCachedDns(cacheKey, entry);
			return entry;
		}

		if (mxHosts.length === 0) {
			const entry: DomainDnsCacheEntry = {
				expiresAt: now + options.negativeCacheTtlMs,
				mxHosts: [],
				mxResolved: false,
				mxIpValid: false,
				disposableMx: false,
				privacyRelayMx: false,
				dnsFailure: false,
				failureReason: 'mx',
				failureDetail: 'No valid MX records found',
			};
			this.setCachedDns(cacheKey, entry);
			return entry;
		}

		// MX ホスト名による捨てアド・プライバシーリレー検知
		// メールドメイン単位の許可リストは共有 MX の誤検知救済にも効かせる
		const emailDomainAllowlisted = matchesDomainSet(domain, allowlistDomains);
		const disposableMx = !emailDomainAllowlisted && mxHosts.some(host => this.isDisposableMxHost(host, allowlistDomains));
		const privacyRelayMx = !emailDomainAllowlisted && mxHosts.some(host => this.isPrivacyRelay(host, allowlistDomains));

		// 上位 MX ホストが実在し、かつパブリックルーティング可能な IP を持つか検証
		const targets = mxHosts.slice(0, options.maxMxHostsToVerify);
		const ipResults = await Promise.all(targets.map(host => this.resolveHostIps(host)));
		const allIps = ipResults.flatMap(result => result.ips);
		const mxIpDnsFailure = ipResults.some(result => result.dnsFailure);
		const mxIpValid = allIps.some(isPublicRoutableIp);

		if (!mxIpValid) {
			const entry: DomainDnsCacheEntry = {
				expiresAt: now + options.negativeCacheTtlMs,
				mxHosts,
				mxResolved: true,
				mxIpValid: false,
				disposableMx,
				privacyRelayMx,
				dnsFailure: mxIpDnsFailure,
				...(mxIpDnsFailure ? {} : {
					failureReason: 'mx' as const,
					failureDetail: allIps.length === 0
						? 'MX hosts failed to resolve to any A/AAAA record'
						: 'MX hosts resolve only to non-public / reserved IP addresses',
				}),
			};
			this.setCachedDns(cacheKey, entry);
			return entry;
		}

		let hasSpf: boolean | undefined;
		let hasDmarc: boolean | undefined;
		let txtDnsFailure = false;
		if (options.requireSpfOrDmarc) {
			const auth = await this.checkSpfAndDmarc(domain);
			hasSpf = auth.hasSpf;
			hasDmarc = auth.hasDmarc;
			txtDnsFailure = auth.dnsFailure && !hasSpf && !hasDmarc;
		}

		const entry: DomainDnsCacheEntry = {
			expiresAt: now + options.cacheTtlMs,
			mxHosts,
			mxResolved: true,
			mxIpValid: true,
			disposableMx,
			privacyRelayMx,
			dnsFailure: mxIpDnsFailure || txtDnsFailure,
			spfDmarcDnsFailure: txtDnsFailure,
			hasSpf,
			hasDmarc,
		};
		this.setCachedDns(cacheKey, entry);
		return entry;
	}

	/**
	 * メールアドレスを多層検証する
	 * @param emailAddress 検証対象メールアドレス
	 * @param runtimeBannedHosts 呼び出し時点の最新の禁止ドメイン一覧（Meta 更新に追従するため）
	 */
	public async validate(
		emailAddress: string,
		runtimeBannedHosts?: string[],
		runtimeOptions: ActiveEmailValidatorRuntimeOptions = {},
	): Promise<ActiveEmailValidationResult> {
		const options = { ...this.options, ...runtimeOptions };
		const allowlistDomains = new Set(this.allowlistDomains);
		if (runtimeOptions.allowlistDomains) {
			for (const allowlisted of runtimeOptions.allowlistDomains) {
				const normalized = normalizeHostname(allowlisted);
				if (normalized) allowlistDomains.add(normalized);
			}
		}
		const checks: ActiveEmailValidationChecks = {
			syntax: false,
			disposableDomain: false,
			disposableMx: false,
			privacyRelay: false,
			roleAccount: false,
			bannedMx: false,
			mxResolved: false,
			mxIpValid: false,
			dnsFailure: false,
		};

		// Layer 1: 構文・エンコーディング・予約ドメイン
		const parsed = this.parseAndValidateSyntax(emailAddress);
		if (!parsed.valid || !parsed.domain) {
			return {
				valid: false,
				reason: 'format',
				detail: parsed.detail,
				checks,
			};
		}
		checks.syntax = true;
		const domain = parsed.domain;
		const localPartForRoleCheck = (parsed.local ?? '').toLowerCase().split('+')[0].replaceAll('.', '').replaceAll('-', '').replaceAll('_', '');
		checks.roleAccount = ROLE_ACCOUNT_LOCAL_PARTS.some(role => role.replaceAll('-', '') === localPartForRoleCheck);
		checks.privacyRelay = this.isPrivacyRelay(domain, allowlistDomains);

		// リモート捨てアドリストの更新（初回のみ待機、以降はバックグラウンド更新）
		const now = Date.now();
		const canAttemptRefresh = this.options.remoteDisposableListUrls.length > 0 && now >= this.remoteListNextRetryAt;
		if (this.remoteListLastFetchedAt === 0 && canAttemptRefresh) {
			await this.refreshRemoteDisposableLists();
		} else if (
			canAttemptRefresh
			&& now - this.remoteListLastFetchedAt >= this.options.remoteListRefreshIntervalMs
		) {
			void this.refreshRemoteDisposableLists();
		}

		// Layer 2: ドメイン単位の捨てアド・プライバシーリレーチェック
		if (this.isDisposableDomain(domain, allowlistDomains)) {
			checks.disposableDomain = true;
			return {
				valid: false,
				reason: 'disposable',
				detail: `Disposable email domain detected: ${domain}`,
				normalizedDomain: domain,
				checks,
			};
		}

		if (options.blockPrivacyRelays && checks.privacyRelay) {
			return {
				valid: false,
				reason: 'disposable',
				detail: `Privacy relay domain blocked by policy: ${domain}`,
				normalizedDomain: domain,
				checks,
			};
		}

		// Layer 3: DNS / MX / IP / SPF / DMARC 検証
		const dnsInfo = await this.resolveAndInspectDomainDns(domain, options, allowlistDomains);
		checks.mxResolved = dnsInfo.mxResolved;
		checks.mxIpValid = dnsInfo.mxIpValid;
		checks.disposableMx = dnsInfo.disposableMx;
		checks.privacyRelay = checks.privacyRelay || dnsInfo.privacyRelayMx;
		checks.dnsFailure = dnsInfo.dnsFailure;
		checks.hasSpf = dnsInfo.hasSpf;
		checks.hasDmarc = dnsInfo.hasDmarc;

		if (dnsInfo.failureReason) {
			return {
				valid: false,
				reason: dnsInfo.failureReason,
				detail: dnsInfo.failureDetail,
				normalizedDomain: domain,
				mxHosts: dnsInfo.mxHosts,
				checks,
			};
		}

		// 管理者設定の bannedEmailDomains に MX ホストが該当する場合はブロック
		const bannedHosts = runtimeBannedHosts ?? this.options.bannedHosts;
		if (bannedHosts.length > 0 && dnsInfo.mxHosts.some(host => options.isBlockedHost(bannedHosts, host))) {
			checks.bannedMx = true;
			return {
				valid: false,
				reason: 'mx',
				detail: 'MX host matches banned email domains',
				normalizedDomain: domain,
				mxHosts: dnsInfo.mxHosts,
				checks,
			};
		}

		// MX ホスト共有型の捨てアド業者をブロック
		if (dnsInfo.disposableMx) {
			return {
				valid: false,
				reason: 'disposable',
				detail: `MX host belongs to a disposable email provider (${dnsInfo.mxHosts.join(', ')})`,
				normalizedDomain: domain,
				mxHosts: dnsInfo.mxHosts,
				checks,
			};
		}

		if (options.blockPrivacyRelays && dnsInfo.privacyRelayMx) {
			return {
				valid: false,
				reason: 'disposable',
				detail: `MX host belongs to a privacy relay provider (${dnsInfo.mxHosts.join(', ')})`,
				normalizedDomain: domain,
				mxHosts: dnsInfo.mxHosts,
				checks,
			};
		}

		// Layer 4: オプションの SPF / DMARC 必須チェック
		if (options.requireSpfOrDmarc && dnsInfo.hasSpf === false && dnsInfo.hasDmarc === false && !dnsInfo.spfDmarcDnsFailure) {
			return {
				valid: false,
				reason: 'mx',
				detail: 'Domain has neither SPF nor DMARC TXT records',
				normalizedDomain: domain,
				mxHosts: dnsInfo.mxHosts,
				checks,
			};
		}

		// Layer 5: オプションの SMTP RCPT TO プローブ
		if (options.enableSmtpProbe && dnsInfo.mxHosts.length > 0) {
			// 優先度順に上位 MX から試し、接続・解決不能な場合だけ代替 MX へ進む。
			// 総時間は smtpTimeoutMs に収め、候補数は DNS 側と同じ上限に制限する
			const mxCandidates = dnsInfo.mxHosts.slice(0, options.maxMxHostsToVerify);
			const probeDeadline = Date.now() + options.smtpTimeoutMs;
			let probeResult: SmtpProbeResult = {
				status: 'inconclusive',
				detail: 'No SMTP probe candidates available',
			};

			for (const mxHost of mxCandidates) {
				const remainingTimeoutMs = probeDeadline - Date.now();
				if (remainingTimeoutMs <= 0) {
					probeResult = {
						status: 'inconclusive',
						detail: 'SMTP probe exceeded total time limit',
					};
					break;
				}

				try {
					probeResult = await options.smtpProbe(mxHost, emailAddress, {
						heloHost: options.smtpHeloHost,
						fromAddress: options.smtpFromAddress,
						timeoutMs: remainingTimeoutMs,
						checkCatchAll: true,
					});
				} catch (err) {
					probeResult = {
						status: 'inconclusive',
						detail: `SMTP probe failed for ${mxHost}: ${(err as Error).message}`,
						inconclusiveCause: 'transport',
					};
				}

				if (probeResult.status !== 'inconclusive' || probeResult.inconclusiveCause === 'response') break;
			}

			checks.smtpCatchAll = probeResult.catchAll;

			if (probeResult.status === 'rejected') {
				checks.smtpDeliverable = false;
				return {
					valid: false,
					reason: 'smtp',
					detail: probeResult.detail,
					normalizedDomain: domain,
					mxHosts: dnsInfo.mxHosts,
					checks,
				};
			}

			if (probeResult.status === 'inconclusive') {
				checks.smtpInconclusive = true;
			}

			if (probeResult.status === 'inconclusive' && options.smtpFailClosed) {
				checks.smtpDeliverable = false;
				return {
					valid: false,
					reason: 'smtp',
					detail: probeResult.detail ?? 'SMTP verification inconclusive',
					normalizedDomain: domain,
					mxHosts: dnsInfo.mxHosts,
					checks,
				};
			}

			if (options.rejectCatchAll && probeResult.catchAll) {
				checks.smtpDeliverable = false;
				return {
					valid: false,
					reason: 'smtp',
					detail: 'Catch-all SMTP server rejected by policy',
					normalizedDomain: domain,
					mxHosts: dnsInfo.mxHosts,
					checks,
				};
			}

			if (probeResult.status === 'valid') {
				checks.smtpDeliverable = true;
			}
		}

		return {
			valid: true,
			reason: null,
			normalizedDomain: domain,
			mxHosts: dnsInfo.mxHosts,
			checks,
		};
	}
}
