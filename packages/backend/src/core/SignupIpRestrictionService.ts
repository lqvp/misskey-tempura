/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createHmac, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { OnApplicationShutdown } from '@nestjs/common';
import * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import type { MetasRepository, MiMeta, SignupIpLogsRepository } from '@/models/_.js';
import type { MiUser } from '@/models/User.js';
import type Logger from '@/logger.js';
import { bindThis } from '@/decorators.js';
import { IdService } from '@/core/IdService.js';
import { IpIntelligenceService } from '@/core/IpIntelligenceService.js';
import { LoggerService } from '@/core/LoggerService.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import { IpRangeSet } from '@/misc/ip-range-set.js';
import { getIpPrefix, normalizeIp } from '@/misc/ip-prefix.js';
import {
	evaluateSignupIpPolicy,
	type SignupIpEvaluationResult,
	type SignupIpInviteBypassTarget,
	type SignupIpPolicyConfig,
	type SignupIpSourceAvailability,
} from '@/misc/signup-ip-policy.js';

export type SignupIpRestrictionOutcome = SignupIpEvaluationResult & {
	logId: string | null;
};

const BLOCK_LOG_DEDUPE_TTL_SEC = 3600;

@Injectable()
export class SignupIpRestrictionService implements OnApplicationShutdown {
	private logger: Logger;
	private allowlistCacheKey: string | null = null;
	private allowlistRangeSet: IpRangeSet | null = null;
	private secret: string | null = null;
	private secretLoading: Promise<string> | null = null;

	constructor(
		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.metasRepository)
		private metasRepository: MetasRepository,

		@Inject(DI.signupIpLogsRepository)
		private signupIpLogsRepository: SignupIpLogsRepository,

		@Inject(DI.redis)
		private redisClient: Redis.Redis,

		@Inject(DI.redisForSub)
		private redisForSub: Redis.Redis,

		private ipIntelligenceService: IpIntelligenceService,
		private idService: IdService,
		loggerService: LoggerService,
	) {
		this.logger = loggerService.getLogger('signup-ip-restriction');
		this.redisForSub.on('message', this.onMessage);
	}

	@bindThis
	private onMessage(_: string, data: string): void {
		try {
			const obj = JSON.parse(data);
			if (obj.channel === 'internal') {
				const { type } = obj.message as GlobalEvents['internal']['payload'];
				if (type === 'metaUpdated') {
					this.allowlistCacheKey = null;
					this.allowlistRangeSet = null;
				}
			}
		} catch {
			// ignore malformed pubsub message
		}
	}

	@bindThis
	public onApplicationShutdown(): void {
		this.redisForSub.off('message', this.onMessage);
	}

	private getPolicyConfig(): SignupIpPolicyConfig {
		return {
			enabled: this.meta.enableSignupIpRestriction,
			countryMode: this.meta.signupIpCountryMode,
			countries: this.meta.signupIpCountries,
			countryAction: this.meta.signupIpCountryAction,
			unknownCountryAction: this.meta.signupIpUnknownCountryAction,
			untrustedIpAction: this.meta.signupIpUntrustedIpAction,
			dataFailureMode: this.meta.signupIpDataFailureMode,
			torAction: this.meta.signupIpTorAction,
			spamhausDropAction: this.meta.signupIpSpamhausDropAction,
			vpnAction: this.meta.signupIpVpnAction,
			datacenterAction: this.meta.signupIpDatacenterAction,
			icloudRelayAction: this.meta.signupIpIcloudRelayAction,
			inviteBypassMode: this.meta.signupIpInviteBypassMode,
			inviteBypassTargets: this.meta.signupIpInviteBypassTargets,
			allowlistAsns: this.meta.signupIpAllowlistAsns,
		};
	}

	private getSourceAvailability(ip?: string): SignupIpSourceAvailability {
		const loaded = new Set(this.ipIntelligenceService.getStatus().filter(s => s.loaded).map(s => s.name));
		const normalizedIp = ip != null ? normalizeIp(ip) : null;
		const isV6 = normalizedIp?.includes(':') ?? false;
		return {
			country: loaded.has('country'),
			asn: loaded.has('asn'),
			tor: loaded.has('tor'),
			spamhaus: loaded.has('asn') && loaded.has('spamhausAsnDrop') && (isV6 ? loaded.has('spamhausDropV6') : loaded.has('spamhausDropV4')),
			vpn: isV6 ? loaded.has('vpnV6') : loaded.has('vpn'),
			datacenter: isV6 ? loaded.has('datacenterV6') : loaded.has('datacenter'),
			icloudPrivateRelay: loaded.has('icloudPrivateRelay'),
		};
	}

	private getAllowlistRangeSet(): IpRangeSet | null {
		const cidrs = this.meta.signupIpAllowlistCidrs;
		const cacheKey = cidrs.join('\n');
		if (this.allowlistCacheKey === cacheKey) {
			return this.allowlistRangeSet;
		}
		this.allowlistCacheKey = cacheKey;
		if (cidrs.length === 0) {
			this.allowlistRangeSet = null;
			return null;
		}
		this.allowlistRangeSet = IpRangeSet.fromCidrs(cidrs);
		return this.allowlistRangeSet;
	}

	private async ensureSecret(): Promise<string> {
		if (this.secret != null) return this.secret;
		this.secretLoading ??= this.loadSecret().finally(() => {
			this.secretLoading = null;
		});
		this.secret = await this.secretLoading;
		return this.secret;
	}

	private async loadSecret(): Promise<string> {
		await this.metasRepository.createQueryBuilder()
			.update()
			.set({ loginRiskSecret: randomBytes(32).toString('hex') })
			.where('id = :id', { id: this.meta.id })
			.andWhere('"loginRiskSecret" IS NULL')
			.execute();
		const row = await this.metasRepository.findOne({ where: { id: this.meta.id }, select: { id: true, loginRiskSecret: true } });
		if (row?.loginRiskSecret == null) throw new Error('failed to load the signup ip restriction secret');
		return row.loginRiskSecret;
	}

	@bindThis
	public async evaluateAndRecord(params: {
		ip: string;
		inviteKind: SignupIpInviteBypassTarget | null;
		recordLog?: boolean;
	}): Promise<SignupIpRestrictionOutcome> {
		const policy = this.getPolicyConfig();
		if (policy.enabled) await this.ipIntelligenceService.ensureDiskLoaded();
		// 登録制限は拒否・承認制送りに使うため、クライアントが偽装できる cf-ipcountry を採用しない。
		// login risk 側では補助情報としてヘッダーを使うが、ここでは接続元 IP のローカル判定だけを使う
		const intel = this.ipIntelligenceService.lookup(params.ip, {});
		const result = evaluateSignupIpPolicy(intel, policy, {
			ip: params.ip,
			inviteKind: params.inviteKind,
			allowlistRangeSet: this.getAllowlistRangeSet(),
			sourceAvailability: this.getSourceAvailability(params.ip),
		});

		if (result.reasons.includes('untrustedIp')) {
			this.logger.warn(`signup client IP looks private or invalid (${params.ip}); decision=${result.decision}`);
		}

		if (result.decision === 'allow' || params.recordLog === false) {
			return { ...result, logId: null };
		}

		let ipPrefixHash: string | null = null;
		const prefix = result.normalizedIp != null ? getIpPrefix(result.normalizedIp) : null;
		if (prefix != null) {
			try {
				const secret = await this.ensureSecret();
				ipPrefixHash = createHmac('sha256', secret).update(`signup-prefix:${prefix}`).digest('hex');
			} catch (err) {
				this.logger.warn(`failed to hash signup IP prefix: ${err}`);
			}
		}

		const logId = this.idService.gen();
		const dedupeActor = ipPrefixHash ?? result.normalizedIp ?? 'unknown';
		const blockLogDedupeKey = result.decision === 'block'
			? `signupIpRestriction:blockLogDedupe:${dedupeActor}:${result.decision}:${result.reasons.join(',')}`
			: null;

		// block ログは分散ボット連打による肥大化を防ぐため 1 時間単位で重複排除する
		// (requireApproval / logOnly は監査・承認判断のため常に記録する)
		if (blockLogDedupeKey != null) {
			try {
				const acquired = await this.redisClient.set(blockLogDedupeKey, logId, 'EX', BLOCK_LOG_DEDUPE_TTL_SEC, 'NX');
				if (acquired == null) {
					return { ...result, logId: null };
				}
			} catch (err) {
				this.logger.warn(`failed to check block log dedupe key: ${err}`);
			}
		}

		try {
			await this.signupIpLogsRepository.insert({
				id: logId,
				createdAt: new Date(),
				ip: result.normalizedIp ?? params.ip.slice(0, 128),
				ipPrefixHash,
				country: result.country,
				asn: result.asn,
				reasons: result.reasons,
				decision: result.decision,
				inviteBypassed: result.inviteBypassed,
				userId: null,
			});
			return { ...result, logId };
		} catch (err) {
			if (blockLogDedupeKey != null) {
				// Redis 障害時に拒否応答を遅らせないよう、所有者確認つきの解放は後処理に回す
				void this.redisClient.eval(
					'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end',
					1,
					blockLogDedupeKey,
					logId,
				).catch(releaseErr => {
					this.logger.warn(`failed to release block log dedupe key: ${releaseErr}`);
				});
			}
			this.logger.warn(`failed to record signup IP log: ${err}`);
			return { ...result, logId: null };
		}
	}

	@bindThis
	public async dryRun(ip: string, inviteKind: SignupIpInviteBypassTarget | null, countryOverride?: string | null): Promise<{
		intel: ReturnType<IpIntelligenceService['lookup']>;
		evaluation: SignupIpEvaluationResult;
		sources: ReturnType<IpIntelligenceService['getStatus']>;
	}> {
		return this.ipIntelligenceService.withDiskDataForInspection(() => {
			const policy = { ...this.getPolicyConfig(), enabled: true };
			const intel = this.ipIntelligenceService.lookup(ip, {});
			const effectiveIntel = countryOverride ? { ...intel, country: countryOverride.toUpperCase() } : intel;
			const evaluation = evaluateSignupIpPolicy(effectiveIntel, policy, {
				ip,
				inviteKind,
				allowlistRangeSet: this.getAllowlistRangeSet(),
				sourceAvailability: this.getSourceAvailability(ip),
			});
			return {
				intel: effectiveIntel,
				evaluation,
				sources: this.ipIntelligenceService.getStatus(),
			};
		});
	}

	@bindThis
	public async getLogSummary(logId: string | null | undefined): Promise<{
		decision: Exclude<SignupIpEvaluationResult['decision'], 'allow'>;
		reasons: SignupIpEvaluationResult['reasons'];
		country: string | null;
		asn: number | null;
	} | null> {
		if (!logId) return null;
		try {
			const log = await this.signupIpLogsRepository.findOneBy({ id: logId });
			if (log == null) return null;
			return {
				decision: log.decision,
				reasons: log.reasons,
				country: log.country,
				asn: log.asn,
			};
		} catch (err) {
			this.logger.warn(`failed to load signup IP log ${logId}: ${err}`);
			return null;
		}
	}

	@bindThis
	public async attachUserToLog(logId: string | null | undefined, userId: MiUser['id']): Promise<void> {
		if (!logId) return;
		try {
			await this.signupIpLogsRepository.update({ id: logId }, { userId });
		} catch (err) {
			this.logger.warn(`failed to attach user ${userId} to signup IP log ${logId}: ${err}`);
		}
	}
}
