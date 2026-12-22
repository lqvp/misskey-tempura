/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import type { Reader, Response as MmdbResponse } from 'mmdb-lib';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import type { MiMeta } from '@/models/_.js';
import type Logger from '@/logger.js';
import { bindThis } from '@/decorators.js';
import { IpRangeSet } from '@/misc/ip-range-set.js';
import { normalizeIp } from '@/misc/ip-prefix.js';
import { loadMmdbLib } from '@/misc/heavy-dependencies.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import { LoggerService } from '@/core/LoggerService.js';
import type { IncomingHttpHeaders } from 'node:http';
import type { OnApplicationShutdown, OnModuleInit } from '@nestjs/common';

export type IpIntel = { country: string | null; asn: number | null; asnOrg: string | null; tor: boolean; spamhausDrop: boolean; datacenter: boolean; vpn: boolean; icloudPrivateRelay: boolean };
export type IpIntelSourceName = 'country' | 'asn' | 'tor' | 'spamhausDropV4' | 'spamhausDropV6' | 'spamhausAsnDrop' | 'datacenter' | 'datacenterV6' | 'vpn' | 'vpnV6' | 'icloudPrivateRelay';
export type IpIntelSourceStatus = { name: IpIntelSourceName; loaded: boolean; version: string | null; updatedAt: string | null; entries: number | null };

type IpIntelSourceFormat = 'mmdb' | 'lines' | 'csvFirstColumn' | 'spamhausNdjson' | 'spamhausAsnNdjson';

const SAPICS_BASE = 'https://github.com/sapics/ip-location-db/releases/download';

export const IP_INTEL_SOURCES: readonly {
	name: IpIntelSourceName;
	url: string;
	fileName: string;
	format: IpIntelSourceFormat;
	/** sha256 の照合先 (sapics のみ)。upstream の更新が非原子的なので、古い checksum の不一致は警告扱いにする */
	checksumUrl?: string;
}[] = [
	{ name: 'country', url: `${SAPICS_BASE}/latest/user-country.mmdb`, fileName: 'user-country.mmdb', format: 'mmdb', checksumUrl: `${SAPICS_BASE}/checksum/user-country.mmdb.sha256` },
	{ name: 'asn', url: `${SAPICS_BASE}/latest/origin-asn.mmdb`, fileName: 'origin-asn.mmdb', format: 'mmdb', checksumUrl: `${SAPICS_BASE}/checksum/origin-asn.mmdb.sha256` },
	{ name: 'tor', url: 'https://check.torproject.org/torbulkexitlist', fileName: 'torbulkexitlist', format: 'lines' },
	{ name: 'spamhausDropV4', url: 'https://www.spamhaus.org/drop/drop_v4.json', fileName: 'spamhaus-drop_v4.json', format: 'spamhausNdjson' },
	{ name: 'spamhausDropV6', url: 'https://www.spamhaus.org/drop/drop_v6.json', fileName: 'spamhaus-drop_v6.json', format: 'spamhausNdjson' },
	{ name: 'spamhausAsnDrop', url: 'https://www.spamhaus.org/drop/asndrop.json', fileName: 'spamhaus-asndrop.json', format: 'spamhausAsnNdjson' },
	// X4BNet は datacenter / vpn ともに末尾が ipv4.txt なので接頭辞で区別する
	{ name: 'datacenter', url: 'https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/datacenter/ipv4.txt', fileName: 'x4bnet-datacenter-ipv4.txt', format: 'lines' },
	{ name: 'datacenterV6', url: 'https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/datacenter/ipv6.txt', fileName: 'x4bnet-datacenter-ipv6.txt', format: 'lines' },
	{ name: 'vpn', url: 'https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/vpn/ipv4.txt', fileName: 'x4bnet-vpn-ipv4.txt', format: 'lines' },
	{ name: 'vpnV6', url: 'https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/vpn/ipv6.txt', fileName: 'x4bnet-vpn-ipv6.txt', format: 'lines' },
	{ name: 'icloudPrivateRelay', url: 'https://mask-api.icloud.com/egress-ip-ranges.csv', fileName: 'apple-icloud-private-relay.csv', format: 'csvFirstColumn' },
];

const VERSIONS_KEY = 'loginRisk:ipdata:versions';
const VALIDATORS_KEY = 'loginRisk:ipdata:validators';
const DOWNLOAD_OPTIONS = { timeout: 60_000, size: 64 * 1024 * 1024 };

type IpIntelSourceValidator = {
	etag?: string;
	lastModified?: string;
	version?: string;
};

type DownloadedResponse = {
	status: number;
	body: Buffer;
	etag: string | null;
	lastModifiedHeader: string | null;
	lastModified: number | null;
};

type CountryRecord = { country_code?: string };
type AsnRecord = { autonomous_system_number?: number; autonomous_system_organization?: string };

type ParsedSource =
	| { kind: 'mmdb'; reader: Reader<MmdbResponse>; entries: null }
	| { kind: 'ranges'; set: IpRangeSet; entries: number }
	| { kind: 'asns'; set: Set<number>; entries: number };

type LoadedSource = {
	data: ParsedSource;
	version: string;
	updatedAt: Date;
};

type DownloadedSource = {
	loaded: LoadedSource;
	/** 現行データの再利用ではなく、今回の取得内容を実際に採用したか */
	applied: boolean;
};

function sha256(buf: Buffer): string {
	return createHash('sha256').update(buf).digest('hex');
}

function isCidrOrIp(line: string): boolean {
	const slash = line.indexOf('/');
	return normalizeIp(slash < 0 ? line : line.slice(0, slash)) != null;
}

/** 壊れたデータなら例外を投げる */
async function parseSource(format: IpIntelSourceFormat, buf: Buffer): Promise<ParsedSource> {
	switch (format) {
		case 'mmdb': {
			const { Reader } = await loadMmdbLib();
			return { kind: 'mmdb', reader: new Reader<MmdbResponse>(buf), entries: null };
		}
		case 'lines':
		case 'csvFirstColumn': {
			const cidrs: string[] = [];
			const isCsv = format === 'csvFirstColumn';
			for (const rawLine of buf.toString('utf-8').split('\n')) {
				const commaIdx = isCsv ? rawLine.indexOf(',') : -1;
				const entry = (commaIdx >= 0 ? rawLine.slice(0, commaIdx) : rawLine).trim();
				if (entry !== '' && !entry.startsWith('#') && isCidrOrIp(entry)) {
					cidrs.push(entry);
				}
			}
			if (cidrs.length === 0) throw new Error('no entries');
			return { kind: 'ranges', set: IpRangeSet.fromCidrs(cidrs), entries: cidrs.length };
		}
		case 'spamhausNdjson':
		case 'spamhausAsnNdjson': {
			const cidrs: string[] = [];
			const asns = new Set<number>();
			let entries = 0;
			for (const line of buf.toString('utf-8').split('\n')) {
				if (line.trim() === '') continue;
				let obj: unknown;
				try {
					obj = JSON.parse(line);
				} catch {
					continue;
				}
				if (typeof obj !== 'object' || obj == null) continue;
				// 末尾のメタデータ行には cidr / asn が無いので読み飛ばす
				if (format === 'spamhausNdjson') {
					const cidr = (obj as { cidr?: unknown }).cidr;
					if (typeof cidr !== 'string' || !isCidrOrIp(cidr)) continue;
					cidrs.push(cidr);
				} else {
					const asn = (obj as { asn?: unknown }).asn;
					if (typeof asn !== 'number' || !Number.isInteger(asn)) continue;
					asns.add(asn);
				}
				entries++;
			}
			if (entries === 0) throw new Error('no entries');
			return format === 'spamhausNdjson'
				? { kind: 'ranges', set: IpRangeSet.fromCidrs(cidrs), entries }
				: { kind: 'asns', set: asns, entries };
		}
	}
}

const COUNTRY_HEADER_RE = /^[A-Z]{2}$/;

@Injectable()
export class IpIntelligenceService implements OnModuleInit, OnApplicationShutdown {
	private logger: Logger;
	private sources = new Map<IpIntelSourceName, LoadedSource>();
	/** 更新処理を直列化する */
	private running: Promise<void> = Promise.resolve();
	private diskDataLoaded = false;
	private inspectionDiskDataUsers = 0;

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.redis)
		private redisClient: Redis.Redis,

		@Inject(DI.redisForSub)
		private redisForSub: Redis.Redis,

		private httpRequestService: HttpRequestService,
		private globalEventService: GlobalEventService,
		loggerService: LoggerService,
	) {
		this.logger = loggerService.getLogger('ip-intelligence');
		this.redisForSub.on('message', this.onMessage);
	}

	public isEnabled(): boolean {
		return this.meta.enableLoginRiskDetection || this.meta.enableSignupIpRestriction;
	}

	/** 起動時はファイルを読むだけで、ネットワークには出ない */
	public async onModuleInit(): Promise<void> {
		if (!this.isEnabled()) return;
		await this.loadAllFromDiskIfEnabled();

		if (process.env.NODE_ENV !== 'test') {
			// 他のプロセスが更新した版に追いつく。起動は待たせない
			this.syncWithRemoteVersions().catch(err => {
				this.logger.warn(`failed to sync ip data: ${err}`);
			});
		}
	}

	@bindThis
	private async onMessage(_: string, data: string): Promise<void> {
		const obj = JSON.parse(data);

		if (obj.channel === 'internal') {
			const { type, body } = obj.message as GlobalEvents['internal']['payload'];
			if (type === 'metaUpdated') {
				const wasEnabled = body.before == null ? null : body.before.enableLoginRiskDetection || body.before.enableSignupIpRestriction;
				const enabled = body.after.enableLoginRiskDetection || body.after.enableSignupIpRestriction;
				if (enabled && wasEnabled !== true) {
					this.loadAndSyncInBackground();
				} else if (!enabled && wasEnabled !== false) {
					this.releaseIfDisabled().catch(err => {
						this.logger.warn(`failed to release ip data: ${err}`);
					});
				}
			} else if (type === 'ipIntelligenceUpdated' && this.isEnabled()) {
				this.loadAndSyncInBackground();
			}
		}
	}

	@bindThis
	public lookup(ip: string, headers: IncomingHttpHeaders): IpIntel {
		const intel: IpIntel = { country: null, asn: null, asnOrg: null, tor: false, spamhausDrop: false, datacenter: false, vpn: false, icloudPrivateRelay: false };

		try {
			const normalized = normalizeIp(ip);
			if (normalized != null) {
				try {
					const country = this.getReader('country')?.get(normalized) as CountryRecord | null | undefined;
					if (typeof country?.country_code === 'string') intel.country = country.country_code;

					const asn = this.getReader('asn')?.get(normalized) as AsnRecord | null | undefined;
					if (typeof asn?.autonomous_system_number === 'number') intel.asn = asn.autonomous_system_number;
					if (typeof asn?.autonomous_system_organization === 'string') intel.asnOrg = asn.autonomous_system_organization;
				} catch (err) {
					// MMDB の一部レコードが壊れていても、CIDR リスト側の判定は残す
					this.logger.warn(`mmdb lookup failed for ${ip}: ${err}`);
				}

				intel.tor = this.inRanges('tor', normalized);
				intel.spamhausDrop = this.inRanges('spamhausDropV4', normalized)
					|| this.inRanges('spamhausDropV6', normalized)
					|| (intel.asn != null && this.inAsns('spamhausAsnDrop', intel.asn));
				intel.datacenter = this.inRanges('datacenter', normalized) || this.inRanges('datacenterV6', normalized);
				intel.vpn = this.inRanges('vpn', normalized) || this.inRanges('vpnV6', normalized);
				intel.icloudPrivateRelay = this.inRanges('icloudPrivateRelay', normalized);
			}

			if (this.config.loginRisk.trustCloudflareHeaders) {
				// cf-ipcountry はクライアントから自由に偽装できるヘッダーのため、
				// Cloudflare が実際に付与する他のヘッダー (cf-ray / cf-connecting-ip) が
				// 同時に存在するときだけ採用する (ヘッダー単独の詐称を難しくする)
				const cfRay = headers['cf-ray'];
				const cfConnectingIp = headers['cf-connecting-ip'];
				const looksLikeCloudflare = (typeof cfRay === 'string' && cfRay.length > 0)
					|| (typeof cfConnectingIp === 'string' && cfConnectingIp.length > 0);
				const cf = headers['cf-ipcountry'];
				if (looksLikeCloudflare && typeof cf === 'string' && COUNTRY_HEADER_RE.test(cf) && cf !== 'XX' && cf !== 'T1') {
					intel.country = cf;
				}
			}
		} catch (err) {
			this.logger.warn(`lookup failed for ${ip}: ${err}`);
		}

		return intel;
	}

	/** 日次ジョブから呼ぶ。取得→検証→保存→Redis に版を記録→全プロセスへ通知 */
	@bindThis
	public updateAll(): Promise<void> {
		return this.serialize(async () => {
			if (!this.isEnabled()) {
				this.sources.clear();
				this.diskDataLoaded = false;
				return;
			}

			if (!this.config.loginRisk.autoUpdate) {
				await this.loadAllFromDiskAndMarkLoaded();
				// 他のプロセスにも再読み込みさせる
				this.globalEventService.publishInternalEvent('ipIntelligenceUpdated', {});
				return;
			}

			const failed: IpIntelSourceName[] = [];
			for (const source of IP_INTEL_SOURCES) {
				try {
					const { loaded, applied } = await this.downloadAndApply(source);
					const record = `${loaded.version}|${loaded.updatedAt.toISOString()}`;
					if (applied) {
						await this.redisClient.hset(VERSIONS_KEY, source.name, record);
					} else {
						// 再利用版は既存の共有版を上書きしないが、未登録なら他ノードが同期できるよう登録する
						await this.redisClient.hsetnx(VERSIONS_KEY, source.name, record);
					}
				} catch (err) {
					failed.push(source.name);
					this.logger.warn(`failed to update ${source.name}, keeping the current data: ${err}`);
				}
			}

			this.globalEventService.publishInternalEvent('ipIntelligenceUpdated', {});

			if (failed.length > 0) {
				throw new Error(`failed to update ip data: ${failed.join(', ')}`);
			}
		});
	}

	/** 起動時と ipIntelligenceUpdated の受信時に呼ぶ。手元の版が Redis の版と違えば取り直す */
	@bindThis
	public syncWithRemoteVersions(): Promise<void> {
		return this.serialize(() => this.syncWithRemoteVersionsInner());
	}

	private async syncWithRemoteVersionsInner(): Promise<void> {
		if (!this.isEnabled()) {
			this.sources.clear();
			this.diskDataLoaded = false;
			return;
		}

		// autoUpdate=false では Redis に版が記録されないので、ファイルを読み直すだけにする
		if (!this.config.loginRisk.autoUpdate) {
			await this.loadAllFromDiskAndMarkLoaded();
			return;
		}

		const remote = await this.redisClient.hgetall(VERSIONS_KEY);

		for (const source of IP_INTEL_SOURCES) {
			const record = remote[source.name];
			if (record == null) continue;
			const remoteVersion = record.split('|')[0];
			if (this.sources.get(source.name)?.version === remoteVersion) continue;

			try {
				// 保存先を共有している構成では、ファイルがすでに新しい版になっている
				await this.loadFromDisk(source);
			} catch (err) {
				// 手元のファイルが壊れていても取り直せるよう、ダウンロードに進む
				this.logger.warn(`failed to load ${source.fileName}, downloading it again: ${err}`);
			}
			if (this.sources.get(source.name)?.version === remoteVersion) continue;

			try {
				await this.downloadAndApply(source);
			} catch (err) {
				this.logger.warn(`failed to sync ${source.name}, keeping the current data: ${err}`);
			}
		}
	}

	@bindThis
	public getStatus(): IpIntelSourceStatus[] {
		return IP_INTEL_SOURCES.map(source => {
			const loaded = this.sources.get(source.name);
			return {
				name: source.name,
				loaded: loaded != null,
				version: loaded?.version ?? null,
				updatedAt: loaded?.updatedAt.toISOString() ?? null,
				entries: loaded?.data.entries ?? null,
			};
		});
	}

	/** テスト用: Buffer やテキストを直接読み込む */
	@bindThis
	public async loadFromBuffers(data: Partial<Record<IpIntelSourceName, Buffer>>): Promise<void> {
		for (const source of IP_INTEL_SOURCES) {
			const buf = data[source.name];
			if (buf == null) continue;
			try {
				await this.apply(source, buf, new Date());
			} catch (err) {
				this.logger.warn(`failed to load ${source.name}: ${err}`);
			}
		}
	}

	private serialize(fn: () => Promise<void>): Promise<void> {
		const next = this.running.then(fn);
		this.running = next.catch(() => {});
		return next;
	}

	/** 判定前に保存済みデータの初回ロードを待つ。管理画面の診断だけ force で無効時も読めるようにする */
	@bindThis
	public ensureDiskLoaded(opts: { force?: boolean } = {}): Promise<void> {
		if (this.diskDataLoaded) return Promise.resolve();
		return this.serialize(async () => {
			if (this.diskDataLoaded) return;
			if (!opts.force && !this.isEnabled()) return;
			await this.loadAllFromDiskAndMarkLoaded();
		});
	}

	/** 無効時の診断では共有キャッシュへ残さず、再診断時にファイル更新を読み直せるようにする */
	@bindThis
	public async withDiskDataForInspection<T>(fn: () => T): Promise<T> {
		this.inspectionDiskDataUsers++;
		try {
			await this.ensureDiskLoaded({ force: true });
			return fn();
		} finally {
			this.inspectionDiskDataUsers--;
			if (this.inspectionDiskDataUsers === 0) {
				await this.releaseIfDisabledAndUnused();
			}
		}
	}

	private releaseIfDisabledAndUnused(): Promise<void> {
		return this.serialize(async () => {
			if (!this.isEnabled() && this.inspectionDiskDataUsers === 0) {
				this.sources.clear();
				this.diskDataLoaded = false;
			}
		});
	}

	private async loadAllFromDiskAndMarkLoaded(): Promise<void> {
		await this.loadAllFromDisk();
		this.diskDataLoaded = true;
	}

	private loadAllFromDiskIfEnabled(): Promise<void> {
		return this.serialize(async () => {
			if (!this.isEnabled()) return;
			await this.loadAllFromDiskAndMarkLoaded();
		});
	}

	private loadAndSyncInBackground(): void {
		// ロード済みの場合はディスク上の旧ファイルでメモリ上の新版を上書きしない
		this.ensureDiskLoaded()
			.then(() => this.isEnabled() ? this.syncWithRemoteVersions() : undefined)
			.catch(err => {
				this.logger.warn(`failed to load ip data: ${err}`);
			});
	}

	private releaseIfDisabled(): Promise<void> {
		return this.serialize(async () => {
			if (!this.isEnabled()) {
				this.sources.clear();
				this.diskDataLoaded = false;
			}
		});
	}

	private getReader(name: 'country' | 'asn'): Reader<MmdbResponse> | null {
		const data = this.sources.get(name)?.data;
		return data?.kind === 'mmdb' ? data.reader : null;
	}

	private inRanges(name: IpIntelSourceName, ip: string): boolean {
		const data = this.sources.get(name)?.data;
		return data?.kind === 'ranges' ? data.set.has(ip) : false;
	}

	private inAsns(name: IpIntelSourceName, asn: number): boolean {
		const data = this.sources.get(name)?.data;
		return data?.kind === 'asns' ? data.set.has(asn) : false;
	}

	/** 解析に失敗したら例外を投げ、今のデータはそのまま残す */
	private async apply(source: typeof IP_INTEL_SOURCES[number], buf: Buffer, updatedAt: Date): Promise<LoadedSource> {
		const loaded = { data: await parseSource(source.format, buf), version: sha256(buf), updatedAt };
		this.sources.set(source.name, loaded);
		return loaded;
	}

	private async loadAllFromDisk(): Promise<void> {
		for (const source of IP_INTEL_SOURCES) {
			try {
				await this.loadFromDisk(source);
			} catch (err) {
				this.logger.warn(`failed to load ${source.fileName}: ${err}`);
			}
		}
	}

	/** ファイルが無ければ何もしない */
	private async loadFromDisk(source: typeof IP_INTEL_SOURCES[number]): Promise<void> {
		const path = join(this.config.loginRisk.dataDir, source.fileName);
		let buf: Buffer;
		let mtime: Date;
		try {
			[buf, mtime] = await Promise.all([fs.readFile(path), fs.stat(path).then(s => s.mtime)]);
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
			throw err;
		}
		if (this.sources.get(source.name)?.version === sha256(buf)) return;
		await this.apply(source, buf, mtime);
	}

	private async download(url: string, validator?: IpIntelSourceValidator): Promise<DownloadedResponse> {
		const headers: Record<string, string> = {};
		if (validator?.etag != null) headers['if-none-match'] = validator.etag;
		if (validator?.lastModified != null) headers['if-modified-since'] = validator.lastModified;

		const res = await this.httpRequestService.send(
			url,
			{ ...DOWNLOAD_OPTIONS, headers },
			{ throwErrorWhenResponseNotOk: false, validators: [] },
		);
		const status = res.status ?? 200;
		const body = Buffer.from(await res.arrayBuffer());
		if (status !== 304 && res.ok === false) {
			throw new Error(`${status} ${res.statusText ?? ''}`.trim());
		}

		const lastModifiedHeader = res.headers.get('last-modified');
		const lastModified = lastModifiedHeader == null ? NaN : Date.parse(lastModifiedHeader);
		return {
			status,
			body,
			etag: res.headers.get('etag'),
			lastModifiedHeader,
			lastModified: Number.isNaN(lastModified) ? null : lastModified,
		};
	}

	private async getValidator(name: IpIntelSourceName): Promise<IpIntelSourceValidator> {
		try {
			const raw = await this.redisClient.hget(VALIDATORS_KEY, name);
			if (raw == null) return {};
			const parsed = JSON.parse(raw) as IpIntelSourceValidator;
			if (typeof parsed !== 'object' || parsed == null) return {};
			return {
				etag: typeof parsed.etag === 'string' ? parsed.etag : undefined,
				lastModified: typeof parsed.lastModified === 'string' ? parsed.lastModified : undefined,
				version: typeof parsed.version === 'string' ? parsed.version : undefined,
			};
		} catch {
			return {};
		}
	}

	private async saveValidator(source: typeof IP_INTEL_SOURCES[number], data: DownloadedResponse): Promise<void> {
		if (data.etag == null && data.lastModifiedHeader == null) return;
		try {
			await this.redisClient.hset(VALIDATORS_KEY, source.name, JSON.stringify({
				etag: data.etag ?? undefined,
				lastModified: data.lastModifiedHeader ?? undefined,
				version: sha256(data.body),
			} satisfies IpIntelSourceValidator));
		} catch (err) {
			this.logger.warn(`failed to save the HTTP validator for ${source.name}: ${err}`);
		}
	}

	private async downloadAndApply(source: typeof IP_INTEL_SOURCES[number]): Promise<DownloadedSource> {
		const validator = await this.getValidator(source.name);
		let data = await this.download(source.url, validator);

		if (data.status === 304) {
			let current = this.sources.get(source.name);
			if (current == null) {
				try {
					await this.loadFromDisk(source);
				} catch (err) {
					this.logger.warn(`failed to load ${source.fileName} after a 304 response: ${err}`);
				}
				current = this.sources.get(source.name);
			}
			if (current != null && validator.version != null && current.version === validator.version) {
				return { loaded: current, applied: false };
			}
			// 304 でもローカルデータが無いか検証子の対象版と合わない場合は、条件なしで取り直す
			data = await this.download(source.url);
		}

		if (source.checksumUrl) {
			const checksum = await this.download(source.checksumUrl);
			const expected = checksum.body.toString('utf-8').trim().split(/\s+/)[0].toLowerCase();
			const actual = sha256(data.body);
			if (expected !== actual) {
				const checksumIsStale = data.lastModified != null && checksum.lastModified != null && checksum.lastModified < data.lastModified;
				if (!checksumIsStale) throw new Error(`sha256 mismatch (expected ${expected}, got ${actual})`);

				// sapics は data release と checksum release を別々に更新するため、上流更新直後は
				// checksum だけが一世代古いことがある。健全な現行データは mismatch で上書きせず、
				// 未取得のときだけ新しい MMDB を parse 検証のうえで採用する。
				const current = this.sources.get(source.name);
				if (current != null) {
					this.logger.warn(`stale sha256 mismatch for ${source.name} (expected ${expected}, got ${actual}), keeping the current data`);
					return { loaded: current, applied: false };
				}
				this.logger.warn(`stale sha256 mismatch for ${source.name} (expected ${expected}, got ${actual}), accepting the downloaded data`);
			}
		}

		// parse 検証を通ったものだけを保存・反映する
		const loaded = await this.apply(source, data.body, new Date());
		await this.save(source.fileName, data.body);
		await this.saveValidator(source, data);
		return { loaded, applied: true };
	}

	/** 一時ファイルに書いてから rename する。書けなければメモリにだけ持つ */
	private async save(fileName: string, buf: Buffer): Promise<void> {
		const dir = this.config.loginRisk.dataDir;
		const tmp = join(dir, `.${fileName}.${randomUUID()}.tmp`);
		try {
			await fs.mkdir(dir, { recursive: true });
			await fs.writeFile(tmp, buf);
			await fs.rename(tmp, join(dir, fileName));
		} catch (err) {
			this.logger.warn(`cannot write ${fileName} to ${dir}, keeping it in memory only: ${err}`);
			await fs.rm(tmp, { force: true }).catch(() => {});
		}
	}

	@bindThis
	public onApplicationShutdown(): void {
		this.redisForSub.off('message', this.onMessage);
	}
}
