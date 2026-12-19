/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { UtilityService } from '@/core/UtilityService.js';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import type Logger from '@/logger.js';
import type { MiMeta, UserProfilesRepository } from '@/models/_.js';
import { LoggerService } from '@/core/LoggerService.js';
import { bindThis } from '@/decorators.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { escapeHtml } from '@/misc/escape-html.js';
import { normalizeEmailForComparison, normalizedEmailSql } from '@/misc/normalize-email.js';
import { loadJuice, loadNodemailer, loadSanitizeHtml } from '@/misc/heavy-dependencies.js';
import { ActiveEmailValidator, matchesDomainSet, normalizeHostname, type ActiveEmailValidationChecks } from '@/misc/active-email-validator.js';
import { evaluateEmailValidationPolicy, type EmailValidationAction, type EmailValidationRiskReason } from '@/misc/email-validation-policy.js';

export type EmailValidationRejectionReason = 'used' | 'format' | 'disposable' | 'mx' | 'smtp' | 'banned' | 'network' | 'blacklist';

export type EmailValidationOptions = {
	includeUsedCheck?: boolean;
	includeSmtpProbe?: boolean;
	includeExternalProviders?: boolean;
};

export type EmailValidationEvaluation = {
	available: boolean;
	reason: EmailValidationRejectionReason | null;
	decision: EmailValidationAction;
	riskReasons: EmailValidationRiskReason[];
	detail: string | null;
	normalizedDomain: string | null;
	mxHosts: string[];
	checks: ActiveEmailValidationChecks | null;
	source: 'none' | 'local' | 'verifymail' | 'truemail';
};

@Injectable()
export class EmailService {
	private logger: Logger;
	private activeEmailValidator: ActiveEmailValidator;

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		private loggerService: LoggerService,
		private utilityService: UtilityService,
		private httpRequestService: HttpRequestService,
	) {
		this.logger = this.loggerService.getLogger('email');
		this.activeEmailValidator = new ActiveEmailValidator({
			isBlockedHost: (blockedHosts, host) => this.utilityService.isBlockedHost(blockedHosts, host),
			smtpHeloHost: this.config.host,
			smtpFromAddress: this.meta.email ?? `noreply@${this.config.host}`,
			enableSmtpProbe: false,
			blockPrivacyRelays: false,
			requireSpfOrDmarc: false,
			fetchText: async (url, timeoutMs) => {
				const res = await this.httpRequestService.send(url, {
					method: 'GET',
					timeout: timeoutMs,
					headers: {
						Accept: 'text/plain',
					},
				});
				return await res.text();
			},
			onLog: (level, message) => {
				if (level === 'warn') {
					this.logger.warn(message);
				} else {
					this.logger.debug(message);
				}
			},
		});
	}

	@bindThis
	public async sendEmail(to: string, subject: string, html: string, text: string) {
		if (!this.meta.enableEmail) return;

		const [{ createTransport }, { default: juice }, { default: sanitizeHtml }] = await Promise.all([
			loadNodemailer(),
			loadJuice(),
			loadSanitizeHtml(),
		]);

		const iconUrl = `${this.config.url}/static-assets/mi-white.png`;
		const emailSettingUrl = `${this.config.url}/settings/email`;

		const enableAuth = this.meta.smtpUser != null && this.meta.smtpUser !== '';

		const sanitizedHtml = sanitizeHtml(html);

		const transporter = createTransport({
			host: this.meta.smtpHost ?? undefined,
			port: this.meta.smtpPort ?? undefined,
			secure: this.meta.smtpSecure,
			ignoreTLS: !enableAuth,
			proxy: this.config.proxySmtp,
			auth: enableAuth ? {
				user: this.meta.smtpUser!,
				pass: this.meta.smtpPass ?? undefined,
			} : undefined,
		});

		const htmlContent = `<!doctype html>
<html>
	<head>
		<meta charset="utf-8">
		<title>${ escapeHtml(subject) }</title>
		<style>
			html {
				background: #eee;
			}

			body {
				padding: 16px;
				margin: 0;
				font-family: sans-serif;
				font-size: 14px;
			}

			a {
				text-decoration: none;
				color: #86b300;
			}
			a:hover {
				text-decoration: underline;
			}

			main {
				max-width: 500px;
				margin: 0 auto;
				background: #fff;
				color: #555;
			}
				main > header {
					padding: 32px;
					background: #86b300;
				}
					main > header > img {
						max-width: 128px;
						max-height: 28px;
						vertical-align: bottom;
					}
				main > article {
					padding: 32px;
				}
					main > article > h1 {
						margin: 0 0 1em 0;
					}
				main > footer {
					padding: 32px;
					border-top: solid 1px #eee;
				}

			nav {
				box-sizing: border-box;
				max-width: 500px;
				margin: 16px auto 0 auto;
				padding: 0 32px;
			}
				nav > a {
					color: #888;
				}
		</style>
	</head>
	<body>
		<main>
			<header>
				<img src="${ escapeHtml(this.meta.logoImageUrl ?? this.meta.iconUrl ?? iconUrl) }"/>
			</header>
			<article>
				<h1>${ escapeHtml(subject) }</h1>
				<div>${ sanitizedHtml }</div>
			</article>
			<footer>
				<a href="${ escapeHtml(emailSettingUrl) }">${ 'Email setting' }</a>
			</footer>
		</main>
		<nav>
			<a href="${ escapeHtml(this.config.url) }">${ escapeHtml(this.config.host) }</a>
		</nav>
	</body>
</html>`;

		const inlinedHtml = juice(htmlContent);

		try {
			const info = await transporter.sendMail({
				from: this.meta.name ? {
					name: this.meta.name,
					address: this.meta.email!,
				} : this.meta.email!,
				to: to,
				subject: subject,
				text: text,
				html: inlinedHtml,
			});

			this.logger.info(`Message sent: ${info.messageId}`);
		} catch (err) {
			this.logger.error(err as Error);
			throw err;
		}
	}

	@bindThis
	public async validateEmailForAccount(emailAddress: string, options: EmailValidationOptions = {}): Promise<{
		available: boolean;
		reason: EmailValidationRejectionReason | null;
	}> {
		const result = await this.validateEmailDetailed(emailAddress, options);
		return {
			available: result.available,
			reason: result.reason,
		};
	}

	@bindThis
	public getEmailValidationStatus(): ReturnType<ActiveEmailValidator['getStatus']> {
		return this.activeEmailValidator.getStatus();
	}

	private normalizeValidationReason(reason: string | null | undefined): EmailValidationRejectionReason | null {
		const formatReason: Record<string, EmailValidationRejectionReason | undefined> = {
			regex: 'format',
			format: 'format',
			disposable: 'disposable',
			mx: 'mx',
			smtp: 'smtp',
			network: 'network',
			blacklist: 'blacklist',
			banned: 'banned',
			used: 'used',
		};
		return reason ? formatReason[reason] ?? null : null;
	}

	private makeEvaluation(params: Partial<EmailValidationEvaluation> & Pick<EmailValidationEvaluation, 'available' | 'reason' | 'decision'>): EmailValidationEvaluation {
		return {
			riskReasons: [],
			detail: null,
			normalizedDomain: null,
			mxHosts: [],
			checks: null,
			source: 'none',
			...params,
		};
	}

	@bindThis
	public async validateEmailDetailed(emailAddress: string, validationOptions: EmailValidationOptions = {}): Promise<EmailValidationEvaluation> {
		if (!this.utilityService.validateEmailFormat(emailAddress)) {
			return this.makeEvaluation({
				available: false,
				reason: 'format',
				decision: 'block',
			});
		}

		if (validationOptions.includeUsedCheck ?? true) {
			// 大文字小文字や + の別名、Gmail のドットを変えただけのアドレスでの使い回しも弾く
			const exist = await this.userProfilesRepository.createQueryBuilder('profile')
				.where('"profile"."emailVerified" = true')
				.andWhere('"profile"."email" IS NOT NULL')
				.andWhere(`(${normalizedEmailSql('"profile"."email"')}) = :normalized`, { normalized: normalizeEmailForComparison(emailAddress) })
				.getCount();

			if (exist !== 0) {
				return this.makeEvaluation({
					available: false,
					reason: 'used',
					decision: 'block',
				});
			}
		}

		const emailDomain = emailAddress.split('@')[1];
		const emailValidationAllowlistDomains = new Set((this.meta.emailValidationAllowlistDomains ?? [])
			.map(domain => normalizeHostname(domain))
			.filter(domain => domain.length > 0));
		// 管理者が明示したドメイン境界の判定を先に行い、不要な DNS / 外部 API 呼び出しを防ぐ
		if (this.meta.emailWhitelist) {
			const isWhitelisted = this.utilityService.isBlockedHost(this.meta.bannedEmailDomains, emailDomain);
			if (!isWhitelisted) {
				return this.makeEvaluation({
					available: false,
					reason: 'banned',
					decision: 'block',
				});
			}
		} else {
			const isBanned = this.utilityService.isBlockedHost(this.meta.bannedEmailDomains, emailDomain);
			if (isBanned) {
				return this.makeEvaluation({
					available: false,
					reason: 'banned',
					decision: 'block',
				});
			}
		}

		let decision: EmailValidationAction = 'allow';
		let reason: EmailValidationRejectionReason | null = null;
		let riskReasons: EmailValidationRiskReason[] = [];
		let detail: string | null = null;
		let normalizedDomain: string | null = null;
		let mxHosts: string[] = [];
		let checks: ActiveEmailValidationChecks | null = null;
		let source: EmailValidationEvaluation['source'] = 'none';

		if (this.meta.enableActiveEmailValidation) {
			source = 'local';
			// emailWhitelist が true の場合、bannedEmailDomains はホワイトリストなので MX 禁止判定には渡さない
			const bannedHostsForMx = this.meta.emailWhitelist ? [] : this.meta.bannedEmailDomains;
			const localResult = await this.activeEmailValidator.validate(emailAddress, bannedHostsForMx, {
				blockPrivacyRelays: false,
				allowImplicitMx: this.meta.emailValidationAllowImplicitMx,
				requireSpfOrDmarc: this.meta.emailValidationRequireSpfOrDmarc,
				enableSmtpProbe: (validationOptions.includeSmtpProbe ?? true) && this.meta.emailValidationEnableSmtpProbe,
				smtpFailClosed: false,
				rejectCatchAll: false,
				smtpFromAddress: this.meta.email ?? `noreply@${this.config.host}`,
				allowlistDomains: this.meta.emailValidationAllowlistDomains,
			});

			normalizedDomain = localResult.normalizedDomain ?? null;
			mxHosts = localResult.mxHosts ?? [];
			checks = localResult.checks;
			detail = localResult.detail ?? null;

			if (!localResult.valid) {
				decision = 'block';
				reason = this.normalizeValidationReason(localResult.reason);
				if (localResult.detail) {
					this.logger.debug(`Active email validation rejected (${localResult.reason}): ${localResult.detail}`);
				}
			} else {
				const policyResult = evaluateEmailValidationPolicy({
					privacyRelay: localResult.checks.privacyRelay,
					roleAccount: localResult.checks.roleAccount,
					dnsFailure: localResult.checks.dnsFailure,
					smtpCatchAll: localResult.checks.smtpCatchAll ?? false,
					smtpInconclusive: localResult.checks.smtpInconclusive ?? false,
				}, {
					privacyRelayAction: this.meta.emailValidationPrivacyRelayAction,
					roleAccountAction: this.meta.emailValidationRoleAccountAction,
					dnsFailureAction: this.meta.emailValidationDnsFailureAction,
					smtpCatchAllAction: this.meta.emailValidationSmtpCatchAllAction,
					smtpInconclusiveAction: this.meta.emailValidationSmtpInconclusiveAction,
				});
				decision = policyResult.decision;
				riskReasons = policyResult.reasons;
			}

			// 外部 API はローカル検証を通った場合だけ証拠ソースとして使い、明確な不達だけを block 側へ引き上げる
			if (decision !== 'block' && (validationOptions.includeExternalProviders ?? true)) {
				let externalValidated: {
					valid: boolean;
					reason?: string | null;
				} | null = null;

				try {
					if (this.meta.enableVerifymailApi && this.meta.verifymailAuthKey != null) {
						source = 'verifymail';
						externalValidated = await this.verifyMail(emailAddress, this.meta.verifymailAuthKey, emailValidationAllowlistDomains);
					} else if (this.meta.enableTruemailApi && this.meta.truemailInstance && this.meta.truemailAuthKey != null) {
						source = 'truemail';
						externalValidated = await this.trueMail(this.meta.truemailInstance, emailAddress, this.meta.truemailAuthKey);
					}
				} catch (err) {
					this.logger.warn(`External email validation failed: ${(err as Error).message}`);
					externalValidated = { valid: false, reason: 'network' };
				}

				if (externalValidated != null && !externalValidated.valid && externalValidated.reason !== 'network') {
					decision = 'block';
					reason = this.normalizeValidationReason(externalValidated.reason);
					riskReasons = [];
				}
			}
		}

		if (decision === 'logOnly' || decision === 'requireApproval') {
			this.logger.info(`Email validation ${decision}: reasons=${riskReasons.join(',')} domain=${normalizedDomain ?? emailDomain}`);
		}

		return this.makeEvaluation({
			available: decision !== 'block',
			reason: decision === 'block' ? reason : null,
			decision,
			riskReasons,
			detail,
			normalizedDomain,
			mxHosts,
			checks,
			source,
		});
	}

	private async verifyMail(emailAddress: string, verifymailAuthKey: string, allowlistDomains: ReadonlySet<string> = new Set()): Promise<{
		valid: boolean;
		reason: 'used' | 'format' | 'disposable' | 'mx' | 'smtp' | 'network' | null;
	}> {
		const endpoint = `https://verifymail.io/api/${encodeURIComponent(emailAddress)}?key=${encodeURIComponent(verifymailAuthKey)}`;
		const res = await this.httpRequestService.send(endpoint, {
			method: 'GET',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded',
				Accept: 'application/json, */*',
			},
		});

		const json = (await res.json()) as Partial<{
			message: string;
			block: boolean;
			catch_all: boolean;
			deliverable_email: boolean;
			disposable: boolean;
			domain: string;
			email_address: string;
			email_provider: string;
			mx: boolean;
			mx_fallback: boolean;
			mx_host: string[];
			mx_ip: string[];
			mx_priority: { [key: string]: number };
			privacy: boolean;
			related_domains: string[];
		}>;

		/* api error: when there is only one `message` attribute in the returned result */
		if (Object.keys(json).length === 1 && Reflect.has(json, 'message')) {
			return {
				valid: false,
				reason: 'network',
			};
		}
		if (json.email_address === undefined) {
			return {
				valid: false,
				reason: 'network',
			};
		}
		if (json.deliverable_email !== undefined && !json.deliverable_email) {
			return {
				valid: false,
				reason: 'smtp',
			};
		}
		const disposableDomain = emailAddress.split('@')[1];
		const disposableAllowlisted = disposableDomain != null && matchesDomainSet(disposableDomain, allowlistDomains);
		if (json.disposable && !disposableAllowlisted) {
			return {
				valid: false,
				reason: 'disposable',
			};
		}
		if (json.mx !== undefined && !json.mx) {
			return {
				valid: false,
				reason: 'mx',
			};
		}
		if (!this.meta.emailWhitelist && json.mx_host?.some(host => this.utilityService.isBlockedHost(this.meta.bannedEmailDomains, host))) {
			return {
				valid: false,
				reason: 'mx',
			};
		}

		return {
			valid: true,
			reason: null,
		};
	}

	private async trueMail<T>(truemailInstance: string, emailAddress: string, truemailAuthKey: string): Promise<{
		valid: boolean;
		reason: 'used' | 'format' | 'blacklist' | 'mx' | 'smtp' | 'network' | T | null;
	}> {
		const endpoint = truemailInstance + '?email=' + encodeURIComponent(emailAddress);
		try {
			const res = await this.httpRequestService.send(endpoint, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Accept: 'application/json',
					Authorization: truemailAuthKey,
				},
				isLocalAddressAllowed: true,
			});

			const json = (await res.json()) as {
				email: string;
				success: boolean;
				error?: string;
				errors?: {
					list_match?: string;
					regex?: string;
					mx?: string;
					smtp?: string;
				} | null;
			};

			if (json.email === undefined) {
				return {
					valid: false,
					reason: 'network',
				};
			}
			if (json.errors?.regex) {
				return {
					valid: false,
					reason: 'format',
				};
			}
			if (json.errors?.smtp) {
				return {
					valid: false,
					reason: 'smtp',
				};
			}
			if (json.errors?.mx) {
				return {
					valid: false,
					reason: 'mx',
				};
			}
			if (!json.success) {
				return {
					valid: false,
					reason: json.errors?.list_match as T || 'blacklist',
				};
			}

			return {
				valid: true,
				reason: null,
			};
		} catch (_) {
			return {
				valid: false,
				reason: 'network',
			};
		}
	}
}
