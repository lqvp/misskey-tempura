/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import * as Redis from 'ioredis';
import type { Mocked } from 'vitest';
import { GlobalModule } from '@/GlobalModule.js';
import { DI } from '@/di-symbols.js';
import { IpIntelligenceService, IP_INTEL_SOURCES } from '@/core/IpIntelligenceService.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { loadConfig } from '@/config.js';
import type { Config } from '@/config.js';

const baseConfig = loadConfig();

const VERSIONS_KEY = 'loginRisk:ipdata:versions';
const VALIDATORS_KEY = 'loginRisk:ipdata:validators';

const EMPTY_INTEL = { country: null, asn: null, asnOrg: null, tor: false, spamhausDrop: false, datacenter: false, vpn: false, icloudPrivateRelay: false };
// node_count=0 の最小MMDB。形式検証だけ必要なテストで使う
const MINIMAL_EMPTY_MMDB = Buffer.from('AAAAAAAAAAAAAAAAAAAAAKvN701heE1pbmQuY29t6VtiaW5hcnlfZm9ybWF0X21ham9yX3ZlcnNpb26hAltiaW5hcnlfZm9ybWF0X21pbm9yX3ZlcnNpb26gS2J1aWxkX2Vwb2NowE1kYXRhYmFzZV90eXBlRHRlc3RLZGVzY3JpcHRpb27gSmlwX3ZlcnNpb26hBElsYW5ndWFnZXMABEpub2RlX2NvdW50wEtyZWNvcmRfc2l6ZaEY', 'base64');
const MINIMAL_EMPTY_MMDB_VARIANT = Buffer.from('AAAAAAAAAAAAAAAAAAAAAKvN701heE1pbmQuY29t6VtiaW5hcnlfZm9ybWF0X21ham9yX3ZlcnNpb26hAltiaW5hcnlfZm9ybWF0X21pbm9yX3ZlcnNpb26gS2J1aWxkX2Vwb2NowE1kYXRhYmFzZV90eXBlRXRlc3QyS2Rlc2NyaXB0aW9u4EppcF92ZXJzaW9uoQRJbGFuZ3VhZ2VzAARKbm9kZV9jb3VudMBLcmVjb3JkX3NpemWhGA==', 'base64');

function mockDownloaded(body: string | Buffer, lastModified: string | null = null) {
	const arrayBuffer = typeof body === 'string'
		? new TextEncoder().encode(body).buffer
		: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
	return {
		arrayBuffer: async () => arrayBuffer,
		headers: { get: (name: string) => name.toLowerCase() === 'last-modified' ? lastModified : null },
	} as any;
}

async function createService(loginRisk: Partial<Config['loginRisk']>) {
	const app = await Test.createTestingModule({
		imports: [GlobalModule],
		providers: [
			IpIntelligenceService,
			LoggerService,
			{ provide: HttpRequestService, useFactory: () => ({ send: vi.fn() }) },
			{ provide: GlobalEventService, useFactory: () => ({ publishInternalEvent: vi.fn() }) },
		],
	})
		.overrideProvider(DI.config)
		.useValue({ ...baseConfig, loginRisk: { ...baseConfig.loginRisk, ...loginRisk } } satisfies Config)
		.compile();
	await app.init();
	app.enableShutdownHooks();
	return app;
}

function setIpIntelligenceEnabled(app: TestingModule, enabled: boolean): void {
	const meta = app.get(DI.meta) as { enableLoginRiskDetection: boolean };
	meta.enableLoginRiskDetection = enabled;
}

function metaUpdatedMessage(before: boolean, after: boolean): string {
	return JSON.stringify({
		channel: 'internal',
		message: {
			type: 'metaUpdated',
			body: {
				before: { enableLoginRiskDetection: before, enableSignupIpRestriction: false },
				after: { enableLoginRiskDetection: after, enableSignupIpRestriction: false },
			},
		},
	});
}

describe('IpIntelligenceService', () => {
	let tmpDir: string;

	beforeAll(() => {
		tmpDir = fs.mkdtempSync(join(os.tmpdir(), 'ipintel-test-'));
	});

	afterAll(() => {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	describe('feature flag lifecycle', () => {
		test('does not load disk data at startup while disabled', async () => {
			const dataDir = join(tmpDir, 'disabled-startup');
			fs.mkdirSync(dataDir, { recursive: true });
			fs.writeFileSync(join(dataDir, 'torbulkexitlist'), '171.25.193.25\n');

			const app = await createService({ dataDir, autoUpdate: false });
			try {
				const svc = app.get(IpIntelligenceService);
				expect(svc.lookup('171.25.193.25', {}).tor).toBe(false);
				expect(svc.getStatus().every(s => !s.loaded)).toBe(true);
			} finally {
				await app.close();
			}
		});

		test('ensureDiskLoaded loads disk data on demand while disabled', async () => {
			const dataDir = join(tmpDir, 'inspection-load');
			fs.mkdirSync(dataDir, { recursive: true });
			fs.writeFileSync(join(dataDir, 'torbulkexitlist'), '171.25.193.25\n');

			const app = await createService({ dataDir, autoUpdate: false });
			try {
				const svc = app.get(IpIntelligenceService);
				expect(svc.lookup('171.25.193.25', {}).tor).toBe(false);

				await svc.ensureDiskLoaded({ force: true });

				expect(svc.lookup('171.25.193.25', {}).tor).toBe(true);
			} finally {
				await app.close();
			}
		});

		test('inspection reloads updated files and releases data while disabled', async () => {
			const dataDir = join(tmpDir, 'inspection-reload');
			fs.mkdirSync(dataDir, { recursive: true });
			fs.writeFileSync(join(dataDir, 'torbulkexitlist'), '192.0.2.1\n');

			const app = await createService({ dataDir, autoUpdate: false });
			try {
				const svc = app.get(IpIntelligenceService);

				await svc.withDiskDataForInspection(() => {
					expect(svc.lookup('192.0.2.1', {}).tor).toBe(true);
					expect(svc.lookup('171.25.193.25', {}).tor).toBe(false);
				});
				expect((svc as any).sources.size).toBe(0);

				fs.writeFileSync(join(dataDir, 'torbulkexitlist'), '171.25.193.25\n');
				await svc.withDiskDataForInspection(() => {
					expect(svc.lookup('171.25.193.25', {}).tor).toBe(true);
				});
				expect((svc as any).sources.size).toBe(0);
			} finally {
				await app.close();
			}
		});

		test('ensureDiskLoaded waits for the lazy load started by metaUpdated', async () => {
			const dataDir = join(tmpDir, 'lazy-race');
			fs.mkdirSync(dataDir, { recursive: true });
			fs.writeFileSync(join(dataDir, 'torbulkexitlist'), '171.25.193.25\n');

			const app = await createService({ dataDir, autoUpdate: false });
			try {
				const svc = app.get(IpIntelligenceService);
				const redisForSub = app.get(DI.redisForSub) as Redis.Redis;

				setIpIntelligenceEnabled(app, true);
				redisForSub.emit('message', 'internal', metaUpdatedMessage(false, true));
				await svc.ensureDiskLoaded();

				expect(svc.lookup('171.25.193.25', {}).tor).toBe(true);
			} finally {
				await app.close();
			}
		});

		test('loads lazily when enabled and releases data when disabled', async () => {
			const dataDir = join(tmpDir, 'lazy-enabled');
			fs.mkdirSync(dataDir, { recursive: true });
			fs.writeFileSync(join(dataDir, 'torbulkexitlist'), '171.25.193.25\n');

			const app = await createService({ dataDir, autoUpdate: false });
			try {
				const svc = app.get(IpIntelligenceService);
				const redisForSub = app.get(DI.redisForSub) as Redis.Redis;
				expect(svc.lookup('171.25.193.25', {}).tor).toBe(false);

				setIpIntelligenceEnabled(app, true);
				redisForSub.emit('message', 'internal', metaUpdatedMessage(false, true));
				await vi.waitFor(() => {
					expect(svc.lookup('171.25.193.25', {}).tor).toBe(true);
				});

				setIpIntelligenceEnabled(app, false);
				redisForSub.emit('message', 'internal', metaUpdatedMessage(true, false));
				await vi.waitFor(() => {
					expect((svc as any).sources.size).toBe(0);
				});
			} finally {
				await app.close();
			}
		});

		test('update notification does not overwrite newer in-memory data with old disk files', async () => {
			const dataDir = join(tmpDir, 'keep-newer-memory');
			fs.mkdirSync(dataDir, { recursive: true });
			fs.writeFileSync(join(dataDir, 'torbulkexitlist'), '192.0.2.1\n');

			const app = await createService({ dataDir, autoUpdate: true });
			try {
				setIpIntelligenceEnabled(app, true);
				const svc = app.get(IpIntelligenceService);
				const redis = app.get(DI.redis) as Redis.Redis;
				await redis.del(VERSIONS_KEY);

				await svc.ensureDiskLoaded();
				expect(svc.lookup('192.0.2.1', {}).tor).toBe(true);

				// 保存に失敗してメモリにだけ新版が残っている状態
				await svc.loadFromBuffers({ tor: Buffer.from('171.25.193.25\n') });
				expect(svc.lookup('171.25.193.25', {}).tor).toBe(true);

				const sync = vi.spyOn(svc, 'syncWithRemoteVersions');
				const redisForSub = app.get(DI.redisForSub) as Redis.Redis;
				redisForSub.emit('message', 'internal', JSON.stringify({
					channel: 'internal',
					message: { type: 'ipIntelligenceUpdated', body: {} },
				}));
				await vi.waitFor(() => {
					expect(sync).toHaveBeenCalledTimes(1);
				});
				await (svc as any).running;

				expect(svc.lookup('171.25.193.25', {}).tor).toBe(true);
			} finally {
				await app.close();
			}
		});
	});

	describe('lookup', () => {
		let app: TestingModule;
		let svc: IpIntelligenceService;

		beforeAll(async () => {
			app = await createService({ dataDir: join(tmpDir, 'empty'), trustCloudflareHeaders: false });
			svc = app.get(IpIntelligenceService);
			await svc.loadFromBuffers({
				tor: Buffer.from('171.25.193.25\n'),
				spamhausDropV4: Buffer.from('{"cidr":"1.10.16.0/20","sblid":"SBL1","rir":"apnic"}\n{"type":"metadata","timestamp":1}\n'),
				spamhausAsnDrop: Buffer.from('{"asn":64500,"rir":"arin"}\n'),
				datacenter: Buffer.from('198.51.100.0/24\n'),
			});
		});

		afterAll(async () => {
			await app.close();
		});

		test('matches loaded lists', async () => {
			expect(svc.lookup('171.25.193.25', {}).tor).toBe(true);
			expect(svc.lookup('1.10.20.1', {}).spamhausDrop).toBe(true);
			expect(svc.lookup('198.51.100.9', {}).datacenter).toBe(true);
			await svc.loadFromBuffers({ vpnV6: Buffer.from('2001:db8:aa::/48\n'), datacenterV6: Buffer.from('2001:db8:dc::/48\n') });
			expect(svc.lookup('2001:db8:aa::1', {}).vpn).toBe(true);
			expect(svc.lookup('2001:db8:dc::1', {}).datacenter).toBe(true);
			expect(svc.lookup('::ffff:171.25.193.25', {}).tor).toBe(true);
		});

		test('unknown without mmdb', () => {
			expect(svc.lookup('203.0.113.1', {})).toEqual(EMPTY_INTEL);
		});

		test('invalid ip does not throw', () => {
			expect(svc.lookup('not an ip', {})).toEqual(EMPTY_INTEL);
		});

		test('broken mmdb is ignored', async () => {
			await expect(svc.loadFromBuffers({ country: Buffer.from('not a mmdb') })).resolves.toBeUndefined();
			expect(svc.lookup('203.0.113.1', {}).country).toBeNull();
			expect(svc.getStatus().find(s => s.name === 'country')!.loaded).toBe(false);
		});

		test('cf-ipcountry is ignored by default', () => {
			expect(svc.lookup('203.0.113.1', { 'cf-ipcountry': 'JP' }).country).toBeNull();
		});

		test('broken mmdb record does not disable range lookups', async () => {
			await svc.loadFromBuffers({ country: MINIMAL_EMPTY_MMDB });
			const reader = (svc as any).sources.get('country').data.reader;
			vi.spyOn(reader, 'get').mockImplementation(() => { throw new Error('broken record'); });

			const result = svc.lookup('171.25.193.25', {});
			expect(result.country).toBeNull();
			expect(result.tor).toBe(true);
		});

		test('status reports list entries', () => {
			const status = svc.getStatus();
			expect(status.map(s => s.name)).toEqual(IP_INTEL_SOURCES.map(s => s.name));
			const tor = status.find(s => s.name === 'tor')!;
			expect(tor.loaded).toBe(true);
			expect(tor.entries).toBe(1);
			expect(tor.version).toBe(createHash('sha256').update('171.25.193.25\n').digest('hex'));
			expect(status.find(s => s.name === 'spamhausDropV4')!.entries).toBe(1);
			expect(status.find(s => s.name === 'vpn')!.loaded).toBe(false);
		});
	});

	describe('trustCloudflareHeaders', () => {
		let app: TestingModule;
		let svc: IpIntelligenceService;

		beforeAll(async () => {
			app = await createService({ dataDir: join(tmpDir, 'empty'), trustCloudflareHeaders: true });
			svc = app.get(IpIntelligenceService);
		});

		afterAll(async () => {
			await app.close();
		});

		test('uses cf-ipcountry when trusted', () => {
			// cf-ray 等の Cloudflare 由来ヘッダーがあるときだけ cf-ipcountry を採用する
			expect(svc.lookup('203.0.113.1', { 'cf-ipcountry': 'JP', 'cf-ray': 'abc123' }).country).toBe('JP');
			expect(svc.lookup('203.0.113.1', { 'cf-ipcountry': 'XX', 'cf-ray': 'abc123' }).country).toBeNull();
			expect(svc.lookup('203.0.113.1', { 'cf-ipcountry': 'T1', 'cf-ray': 'abc123' }).country).toBeNull();
			expect(svc.lookup('203.0.113.1', { 'cf-ipcountry': 'jp', 'cf-ray': 'abc123' }).country).toBeNull();
			// cf-ipcountry 単独(他の CF ヘッダーなし)は詐称の余地があるため採用しない
			expect(svc.lookup('203.0.113.1', { 'cf-ipcountry': 'JP' }).country).toBeNull();
		});
	});

	describe('autoUpdate=false', () => {
		let app: TestingModule;
		let svc: IpIntelligenceService;
		let http: Mocked<HttpRequestService>;
		let events: Mocked<GlobalEventService>;
		let dataDir: string;

		beforeAll(async () => {
			dataDir = join(tmpDir, 'offline');
			fs.mkdirSync(dataDir, { recursive: true });
			app = await createService({ dataDir, autoUpdate: false });
			setIpIntelligenceEnabled(app, true);
			svc = app.get(IpIntelligenceService);
			http = app.get(HttpRequestService) as Mocked<HttpRequestService>;
			events = app.get(GlobalEventService) as Mocked<GlobalEventService>;
		});

		afterAll(async () => {
			await app.close();
		});

		test('sync reloads files placed by the admin without downloading', async () => {
			expect(svc.lookup('171.25.193.25', {}).tor).toBe(false);
			fs.writeFileSync(join(dataDir, 'torbulkexitlist'), '171.25.193.25\n');

			await svc.syncWithRemoteVersions();

			expect(svc.lookup('171.25.193.25', {}).tor).toBe(true);
			expect(http.send).not.toHaveBeenCalled();
		});

		test('updateAll reloads files and notifies other processes without downloading', async () => {
			fs.writeFileSync(join(dataDir, 'x4bnet-vpn-ipv4.txt'), '192.0.2.0/24\n');

			await svc.updateAll();

			expect(svc.lookup('192.0.2.1', {}).vpn).toBe(true);
			expect(http.send).not.toHaveBeenCalled();
			expect(events.publishInternalEvent).toHaveBeenCalledWith('ipIntelligenceUpdated', {});
		});
	});

	describe('ipIntelligenceUpdated event', () => {
		const message = JSON.stringify({ channel: 'internal', message: { type: 'ipIntelligenceUpdated', body: {} } });

		test('does not sync while the feature is disabled, and syncs once it is enabled', async () => {
			const app = await createService({ dataDir: join(tmpDir, 'event'), autoUpdate: true });
			const meta = app.get(DI.meta) as { enableLoginRiskDetection: boolean };
			const original = meta.enableLoginRiskDetection;
			try {
				const svc = app.get(IpIntelligenceService);
				const sync = vi.spyOn(svc, 'syncWithRemoteVersions').mockResolvedValue();
				const redisForSub = app.get(DI.redisForSub) as Redis.Redis;

				meta.enableLoginRiskDetection = false;
				redisForSub.emit('message', 'internal', message);
				expect(sync).not.toHaveBeenCalled();

				meta.enableLoginRiskDetection = true;
				redisForSub.emit('message', 'internal', message);
				await vi.waitFor(() => {
					expect(sync).toHaveBeenCalledTimes(1);
				});
			} finally {
				meta.enableLoginRiskDetection = original;
				await app.close();
			}
		});
	});

	describe('updateAll', () => {
		let app: TestingModule;
		let svc: IpIntelligenceService;
		let http: Mocked<HttpRequestService>;
		let events: Mocked<GlobalEventService>;
		let redis: Redis.Redis;
		let dataDir: string;

		const bodies: Record<string, string | Buffer> = {
			'https://github.com/sapics/ip-location-db/releases/download/latest/user-country.mmdb': MINIMAL_EMPTY_MMDB,
			'https://github.com/sapics/ip-location-db/releases/download/latest/origin-asn.mmdb': MINIMAL_EMPTY_MMDB,
			'https://check.torproject.org/torbulkexitlist': '171.25.193.25\n',
			'https://www.spamhaus.org/drop/drop_v4.json': '{"cidr":"1.10.16.0/20"}\n',
			'https://www.spamhaus.org/drop/drop_v6.json': '{"cidr":"2001:db8::/32"}\n',
			'https://www.spamhaus.org/drop/asndrop.json': '{"asn":64500}\n',
			'https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/datacenter/ipv4.txt': '198.51.100.0/24\n',
			'https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/datacenter/ipv6.txt': '2001:db8:dc::/48\n',
			'https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/vpn/ipv4.txt': '192.0.2.0/24\n',
			'https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/vpn/ipv6.txt': '2001:db8:aa::/48\n',
			'https://mask-api.icloud.com/egress-ip-ranges.csv': '172.224.224.0/24,US,,\n',
		};

		beforeAll(async () => {
			dataDir = join(tmpDir, 'update');
			app = await createService({ dataDir, autoUpdate: true });
			setIpIntelligenceEnabled(app, true);
			svc = app.get(IpIntelligenceService);
			http = app.get(HttpRequestService) as Mocked<HttpRequestService>;
			events = app.get(GlobalEventService) as Mocked<GlobalEventService>;
			redis = app.get(DI.redis);
		});

		beforeEach(async () => {
			await redis.del(VERSIONS_KEY);
			await redis.del(VALIDATORS_KEY);
			http.send.mockReset();
			http.send.mockImplementation(async (url: string) => {
				if (url.endsWith('.sha256')) {
					// mmdb より古い checksum が不一致を返す
					return mockDownloaded('0'.repeat(64) + '  file\n', 'Sat, 05 Dec 2026 03:16:19 GMT');
				}
				const body = bodies[url];
				if (body == null) throw new Error('404');
				return mockDownloaded(body, 'Sun, 06 Dec 2026 02:25:17 GMT');
			});
		});

		afterAll(async () => {
			await redis.del(VERSIONS_KEY);
			await redis.del(VALIDATORS_KEY);
			await app.close();
		});

		test('downloads, saves, records versions and notifies even when the checksum is stale', async () => {
			// checksum は常に不一致を返すが、MMDB の形式自体は正しいので取り込まれる
			const warn = vi.spyOn((svc as any).logger, 'warn');
			await expect(svc.updateAll()).resolves.toBeUndefined();

			expect(warn).toHaveBeenCalledWith(expect.stringContaining('sha256 mismatch for country'));
			expect(warn).toHaveBeenCalledWith(expect.stringContaining('sha256 mismatch for asn'));

			expect(fs.readFileSync(join(dataDir, 'torbulkexitlist'), 'utf-8')).toBe('171.25.193.25\n');
			expect(fs.readFileSync(join(dataDir, 'x4bnet-datacenter-ipv4.txt'), 'utf-8').length).toBeGreaterThan(0);
			expect(svc.lookup('171.25.193.25', {}).tor).toBe(true);
			expect(svc.lookup('198.51.100.1', {}).datacenter).toBe(true);

			const versions = await redis.hgetall(VERSIONS_KEY);
			const torSha = createHash('sha256').update('171.25.193.25\n').digest('hex');
			const mmdbSha = createHash('sha256').update(MINIMAL_EMPTY_MMDB).digest('hex');
			expect(versions.tor.split('|')[0]).toBe(torSha);
			expect(versions.country.split('|')[0]).toBe(mmdbSha);
			expect(versions.asn.split('|')[0]).toBe(mmdbSha);
			expect(versions.spamhausDropV4).toBeDefined();
			const validators = await redis.hgetall(VALIDATORS_KEY);
			expect(JSON.parse(validators.tor).lastModified).toBe('Sun, 06 Dec 2026 02:25:17 GMT');
			expect(JSON.parse(validators.tor).version).toBe(torSha);
			expect(fs.existsSync(join(dataDir, 'user-country.mmdb'))).toBe(true);
			expect(svc.getStatus().find(s => s.name === 'country')!.loaded).toBe(true);

			expect(events.publishInternalEvent).toHaveBeenCalledWith('ipIntelligenceUpdated', {});
		});

		test('uses conditional requests and reuses current data on 304', async () => {
			const torBody = '171.25.193.25\n';
			await svc.loadFromBuffers({ tor: Buffer.from(torBody) });
			await redis.hset(VALIDATORS_KEY, 'tor', JSON.stringify({
				etag: 'tor-etag',
				version: createHash('sha256').update(torBody).digest('hex'),
			}));

			const defaultImplementation = http.send.getMockImplementation()!;
			http.send.mockImplementation(async (url: string) => {
				if (url === 'https://check.torproject.org/torbulkexitlist') {
					return {
						status: 304,
						ok: false,
						statusText: 'Not Modified',
						arrayBuffer: async () => new ArrayBuffer(0),
						headers: { get: () => null },
					} as any;
				}
				return defaultImplementation(url);
			});

			await expect(svc.updateAll()).resolves.toBeUndefined();

			const torCall = http.send.mock.calls.find(([url]) => url === 'https://check.torproject.org/torbulkexitlist');
			expect((torCall?.[1] as { headers?: Record<string, string> } | undefined)?.headers?.['if-none-match']).toBe('tor-etag');
			expect(svc.lookup('171.25.193.25', {}).tor).toBe(true);
			const versions = await redis.hgetall(VERSIONS_KEY);
			expect(versions.tor).toBeDefined();
		});

		test('redownloads when a 304 validator belongs to a different data version', async () => {
			const localTorBody = '192.0.2.1\n';
			const remoteTorBody = '171.25.193.25\n';
			await svc.loadFromBuffers({ tor: Buffer.from(localTorBody) });
			await redis.hset(VALIDATORS_KEY, 'tor', JSON.stringify({
				etag: 'remote-tor-etag',
				version: createHash('sha256').update(remoteTorBody).digest('hex'),
			}));

			const defaultImplementation = http.send.getMockImplementation()!;
			http.send.mockImplementation(async (url: string, options?: { headers?: Record<string, string> }) => {
				if (url === 'https://check.torproject.org/torbulkexitlist' && options?.headers?.['if-none-match'] != null) {
					return {
						status: 304,
						ok: false,
						statusText: 'Not Modified',
						arrayBuffer: async () => new ArrayBuffer(0),
						headers: { get: () => null },
					} as any;
				}
				return defaultImplementation(url);
			});

			await expect(svc.updateAll()).resolves.toBeUndefined();

			const torCalls = http.send.mock.calls.filter(([url]) => url === 'https://check.torproject.org/torbulkexitlist');
			expect(torCalls).toHaveLength(2);
			expect((torCalls[1][1] as { headers?: Record<string, string> }).headers?.['if-none-match']).toBeUndefined();
			expect(svc.lookup('171.25.193.25', {}).tor).toBe(true);
		});

		test('rejects mmdb when the checksum mismatch is not stale', async () => {
			const defaultImplementation = http.send.getMockImplementation()!;
			http.send.mockImplementation(async (url: string) => {
				if (url.endsWith('.sha256')) {
					return mockDownloaded('0'.repeat(64) + '  file\n', 'Sun, 06 Dec 2026 03:16:19 GMT');
				}
				return defaultImplementation(url);
			});

			await expect(svc.updateAll()).rejects.toThrow('failed to update ip data: country, asn');

			const versions = await redis.hgetall(VERSIONS_KEY);
			expect(versions.country).toBeUndefined();
			expect(versions.asn).toBeUndefined();
			expect(versions.tor).toBeDefined();
		});

		test('keeps the current mmdb, preserves a newer shared version, and registers a missing version', async () => {
			await svc.loadFromBuffers({ country: MINIMAL_EMPTY_MMDB, asn: MINIMAL_EMPTY_MMDB });
			const warn = vi.spyOn((svc as any).logger, 'warn');
			const defaultImplementation = http.send.getMockImplementation()!;
			http.send.mockImplementation(async (url: string) => {
				if (url === 'https://github.com/sapics/ip-location-db/releases/download/latest/user-country.mmdb'
					|| url === 'https://github.com/sapics/ip-location-db/releases/download/latest/origin-asn.mmdb') {
					return mockDownloaded(MINIMAL_EMPTY_MMDB_VARIANT, 'Sun, 06 Dec 2026 02:25:17 GMT');
				}
				return defaultImplementation(url);
			});

			const newerSha = createHash('sha256').update(MINIMAL_EMPTY_MMDB_VARIANT).digest('hex');
			await redis.hset(VERSIONS_KEY, 'country', `${newerSha}|${new Date().toISOString()}`);

			await expect(svc.updateAll()).resolves.toBeUndefined();

			const versions = await redis.hgetall(VERSIONS_KEY);
			const currentSha = createHash('sha256').update(MINIMAL_EMPTY_MMDB).digest('hex');
			expect(versions.country.split('|')[0]).toBe(newerSha);
			expect(versions.asn.split('|')[0]).toBe(currentSha);
			expect(warn).toHaveBeenCalledWith(expect.stringContaining('keeping the current data'));
		});

		test('keeps data in memory when dataDir is not writable', async () => {
			const notADir = join(tmpDir, 'not-a-dir');
			fs.writeFileSync(notADir, '');
			const app2 = await createService({ dataDir: notADir, autoUpdate: true });
			setIpIntelligenceEnabled(app2, true);
			const http2 = app2.get(HttpRequestService) as Mocked<HttpRequestService>;
			http2.send.mockImplementation(http.send.getMockImplementation()!);
			try {
				const svc2 = app2.get(IpIntelligenceService);
				await expect(svc2.updateAll()).resolves.toBeUndefined();
				expect(svc2.lookup('171.25.193.25', {}).tor).toBe(true);
			} finally {
				await app2.close();
			}
		});

		test('sync reloads from disk when the local version is stale', async () => {
			const list = '192.0.2.0/24\n';
			fs.writeFileSync(join(dataDir, 'x4bnet-datacenter-ipv4.txt'), list);
			await redis.hset(VERSIONS_KEY, 'datacenter', `${createHash('sha256').update(list).digest('hex')}|${new Date().toISOString()}`);

			await svc.syncWithRemoteVersions();

			expect(http.send).not.toHaveBeenCalled();
			expect(svc.lookup('192.0.2.1', {}).datacenter).toBe(true);
		});

		test('sync downloads the data when the local file is broken', async () => {
			const brokenDir = join(tmpDir, 'broken');
			fs.mkdirSync(brokenDir, { recursive: true });
			fs.writeFileSync(join(brokenDir, 'torbulkexitlist'), 'garbage\n');
			const good = bodies['https://check.torproject.org/torbulkexitlist'] as string;
			await redis.hset(VERSIONS_KEY, 'tor', `${createHash('sha256').update(good).digest('hex')}|${new Date().toISOString()}`);

			const app3 = await createService({ dataDir: brokenDir, autoUpdate: true });
			setIpIntelligenceEnabled(app3, true);
			const http3 = app3.get(HttpRequestService) as Mocked<HttpRequestService>;
			http3.send.mockImplementation(http.send.getMockImplementation()!);
			try {
				const svc3 = app3.get(IpIntelligenceService);
				await svc3.syncWithRemoteVersions();

				expect(http3.send).toHaveBeenCalledWith('https://check.torproject.org/torbulkexitlist', expect.anything(), expect.anything());
				expect(svc3.lookup('171.25.193.25', {}).tor).toBe(true);
				expect(fs.readFileSync(join(brokenDir, 'torbulkexitlist'), 'utf-8')).toBe(good);
			} finally {
				await app3.close();
			}
		});
	});
});
