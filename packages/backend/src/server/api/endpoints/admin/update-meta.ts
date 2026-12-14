/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable, Inject } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { MiMeta } from '@/models/Meta.js';
import type { RolesRepository } from '@/models/_.js';
import { In } from 'typeorm';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MetaService, MetaUpdateConflictError } from '@/core/MetaService.js';
import { QueueService } from '@/core/QueueService.js';
import { parseOpenAiCompatibleLlmExtraParamsJson } from '@/core/OpenAiCompatibleLlmService.js';
import { ApiLoggerService } from '../../ApiLoggerService.js';
import { ApiError } from '../../error.js';
import { normalizeSignupPassphrase } from '@/misc/normalize-signup-passphrase.js';
import { anonymousAccessFlagParamSchemas, applyAnonymousAccessFlagUpdates } from '@/misc/anonymous-access-settings.js';
import { normalizeDeliveryTargetHostname } from '@/misc/delivery-targets.js';
import { isValidCidrOrIp, isValidCountryCode, signupIpActions, signupIpCountryModes, signupIpDataFailureModes, signupIpInviteBypassModes, signupIpInviteBypassTargets } from '@/misc/signup-ip-policy.js';

function normalizeHostList(hosts: string[]): string[] {
	return [...new Set(hosts.map(host => normalizeDeliveryTargetHostname(host)).filter((host): host is string => host != null))];
}

export const meta = {
	tags: ['admin'],

	requireCredential: true,
	requireAdmin: true,
	kind: 'write:admin:meta',

	errors: {
		noSuchRole: {
			message: 'No such role.',
			code: 'NO_SUCH_ROLE',
			id: '5f6e7d8c-9b0a-4c1d-8e2f-3a4b5c6d7e03',
		},
		roleNotAssignable: {
			message: 'Only manual roles can be assigned.',
			code: 'ROLE_NOT_ASSIGNABLE',
			id: '6a7b8c9d-0e1f-4a2b-9c3d-4e5f6a7b8c04',
		},
		followedUserDuplicated: {
			message: 'Some items in "defaultFollowedUsers" and "forciblyFollowedUsers" are duplicated.',
			code: 'FOLLOWED_USER_DUPLICATED',
			id: 'bcf088ec-fec5-42d0-8b9e-16d3b4797a4d',
		},
		invalidLoginRiskThresholds: {
			message: 'loginRiskNotifyThreshold must be less than loginRiskStepUpThreshold.',
			code: 'INVALID_LOGIN_RISK_THRESHOLDS',
			id: '0b4b9a0e-6f0d-4c8e-9d3a-5f2f7a1c8e41',
		},
		invalidSignupIpCountries: {
			message: 'signupIpCountries must contain valid ISO 3166-1 alpha-2 country codes.',
			code: 'INVALID_SIGNUP_IP_COUNTRIES',
			id: '4a9f2d8e-1b3c-4e5a-9c7d-2e8f1a4b6c90',
		},
		emptySignupIpCountryAllowlist: {
			message: 'signupIpCountries must not be empty when signupIpCountryMode is allowlist.',
			code: 'EMPTY_SIGNUP_IP_COUNTRY_ALLOWLIST',
			id: '1e9c3d5a-6b7f-4a2c-8d0e-9f1a2b3c4d5e',
		},
		invalidSignupIpCidrs: {
			message: 'signupIpAllowlistCidrs must contain valid IP addresses or CIDR ranges.',
			code: 'INVALID_SIGNUP_IP_CIDRS',
			id: '7c3e1a5b-8d2f-4b6e-a1c9-5f0d3e7b2a41',
		},
		conflictingLlmUsageRetention: {
			message: 'LLM usage retention settings were changed concurrently. Reload and try again.',
			code: 'CONFLICTING_LLM_USAGE_RETENTION',
			id: '8f08a41f-6c70-4d76-a3f9-33eb2f2b78d2',
		},
		invalidServerOpenAIExtraParams: {
			message: 'serverOpenAIExtraParams must be a JSON object without model, messages, or stream.',
			code: 'INVALID_SERVER_OPENAI_EXTRA_PARAMS',
			id: 'b59dcb43-a91e-4b79-83e0-0b062e937261',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		disableRegistration: { type: 'boolean', nullable: true },
		pinnedUsers: {
			type: 'array', nullable: true, items: {
				type: 'string',
			},
		},
		hiddenTags: {
			type: 'array', nullable: true, items: {
				type: 'string',
			},
		},
		blockedHosts: {
			type: 'array', nullable: true, items: {
				type: 'string',
			},
		},
		sensitiveWords: {
			type: 'array', nullable: true, items: {
				type: 'string',
			},
		},
		prohibitedWords: {
			type: 'array', nullable: true, items: {
				type: 'string',
			},
		},
		prohibitedWordsForNameOfUser: {
			type: 'array', nullable: true, items: {
				type: 'string',
			},
		},
		themeColor: { type: 'string', nullable: true, pattern: '^#[0-9a-fA-F]{6}$' },
		mascotImageUrl: { type: 'string', nullable: true },
		bannerUrl: { type: 'string', nullable: true },
		serverErrorImageUrl: { type: 'string', nullable: true },
		infoImageUrl: { type: 'string', nullable: true },
		notFoundImageUrl: { type: 'string', nullable: true },
		iconUrl: { type: 'string', nullable: true },
		app192IconUrl: { type: 'string', nullable: true },
		app512IconUrl: { type: 'string', nullable: true },
		backgroundImageUrl: { type: 'string', nullable: true },
		logoImageUrl: { type: 'string', nullable: true },
		name: { type: 'string', nullable: true },
		shortName: { type: 'string', nullable: true },
		description: { type: 'string', nullable: true },
		defaultLightTheme: { type: 'string', nullable: true },
		defaultDarkTheme: { type: 'string', nullable: true },
		clientOptions: {
			type: 'object', nullable: false,
			properties: {
				entrancePageStyle: { type: 'string', nullable: false, enum: ['classic', 'simple'] },
				showTimelineForVisitor: { type: 'boolean', nullable: false },
				showActivitiesForVisitor: { type: 'boolean', nullable: false },
			},
		},
		recommendedClientPreferences: {
			type: 'array',
			maxItems: 100,
			items: {
				type: 'object',
				properties: {
					key: { type: 'string', minLength: 1, maxLength: 128 },
					value: {
						anyOf: [
							{ type: 'string', maxLength: 8192 },
							{ type: 'number' },
							{ type: 'boolean' },
							{ type: 'null' },
						],
					},
				},
				required: ['key', 'value'],
			},
		},
		cacheRemoteFiles: { type: 'boolean' },
		cacheRemoteSensitiveFiles: { type: 'boolean' },
		emailRequiredForSignup: { type: 'boolean' },
		enableHcaptcha: { type: 'boolean' },
		hcaptchaSiteKey: { type: 'string', nullable: true },
		hcaptchaSecretKey: { type: 'string', nullable: true },
		enableMcaptcha: { type: 'boolean' },
		mcaptchaSiteKey: { type: 'string', nullable: true },
		mcaptchaInstanceUrl: { type: 'string', nullable: true },
		mcaptchaSecretKey: { type: 'string', nullable: true },
		enableRecaptcha: { type: 'boolean' },
		recaptchaSiteKey: { type: 'string', nullable: true },
		recaptchaSecretKey: { type: 'string', nullable: true },
		enableTurnstile: { type: 'boolean' },
		turnstileSiteKey: { type: 'string', nullable: true },
		turnstileSecretKey: { type: 'string', nullable: true },
		enableCap: { type: 'boolean' },
		capSiteKey: { type: 'string', nullable: true },
		capSecretKey: { type: 'string', nullable: true },
		capInstanceUrl: { type: 'string', nullable: true },
		enableTestcaptcha: { type: 'boolean' },
		googleAnalyticsMeasurementId: { type: 'string', nullable: true },
		sensitiveMediaDetection: { type: 'string', enum: ['none', 'all', 'local', 'remote'] },
		sensitiveMediaDetectionSensitivity: { type: 'string', enum: ['medium', 'low', 'high', 'veryLow', 'veryHigh'] },
		setSensitiveFlagAutomatically: { type: 'boolean' },
		enableSensitiveMediaDetectionForVideos: { type: 'boolean' },
		sensitiveMediaDetectionApiUrl: { type: 'string', nullable: true },
		sensitiveMediaDetectionApiKey: { type: 'string', nullable: true },
		sensitiveMediaDetectionTimeout: { type: 'integer', minimum: 1 },
		sensitiveMediaDetectionMaxImagesPerRequest: { type: 'integer', minimum: 1 },
		maintainerName: { type: 'string', nullable: true },
		maintainerEmail: { type: 'string', nullable: true },
		langs: {
			type: 'array', items: {
				type: 'string',
			},
		},
		deeplAuthKey: { type: 'string', nullable: true },
		deeplIsPro: { type: 'boolean' },
		enableEmail: { type: 'boolean' },
		email: { type: 'string', nullable: true },
		smtpSecure: { type: 'boolean' },
		smtpHost: { type: 'string', nullable: true },
		smtpPort: { type: 'integer', nullable: true },
		smtpUser: { type: 'string', nullable: true },
		smtpPass: { type: 'string', nullable: true },
		enableServiceWorker: { type: 'boolean' },
		swPublicKey: { type: 'string', nullable: true },
		swPrivateKey: { type: 'string', nullable: true },
		tosUrl: { type: 'string', nullable: true },
		repositoryUrl: { type: 'string', nullable: true },
		feedbackUrl: { type: 'string', nullable: true },
		impressumUrl: { type: 'string', nullable: true },
		privacyPolicyUrl: { type: 'string', nullable: true },
		inquiryUrl: { type: 'string', nullable: true },
		useObjectStorage: { type: 'boolean' },
		objectStorageBaseUrl: { type: 'string', nullable: true },
		objectStorageBucket: { type: 'string', nullable: true },
		objectStoragePrefix: { type: 'string', pattern: /^[a-zA-Z0-9-._]*$/.source, nullable: true },
		objectStorageEndpoint: { type: 'string', nullable: true },
		objectStorageRegion: { type: 'string', nullable: true },
		objectStoragePort: { type: 'integer', nullable: true },
		objectStorageAccessKey: { type: 'string', nullable: true },
		objectStorageSecretKey: { type: 'string', nullable: true },
		objectStorageUseSSL: { type: 'boolean' },
		objectStorageUseProxy: { type: 'boolean' },
		objectStorageSetPublicRead: { type: 'boolean' },
		objectStorageS3ForcePathStyle: { type: 'boolean' },
		enableIpLogging: { type: 'boolean' },
		enableActiveEmailValidation: { type: 'boolean' },
		enableVerifymailApi: { type: 'boolean' },
		verifymailAuthKey: { type: 'string', nullable: true },
		enableTruemailApi: { type: 'boolean' },
		truemailInstance: { type: 'string', nullable: true },
		truemailAuthKey: { type: 'string', nullable: true },
		enableChartsForRemoteUser: { type: 'boolean' },
		enableChartsForFederatedInstances: { type: 'boolean' },
		enableStatsForFederatedInstances: { type: 'boolean' },
		enableServerMachineStats: { type: 'boolean' },
		enableIdenticonGeneration: { type: 'boolean' },
		serverRules: { type: 'array', items: { type: 'string' } },
		bannedEmailDomains: { type: 'array', items: { type: 'string' } },
		preservedUsernames: { type: 'array', items: { type: 'string' } },
		manifestJsonOverride: { type: 'string' },
		enableFanoutTimeline: { type: 'boolean' },
		enableFanoutTimelineDbFallback: { type: 'boolean' },
		perLocalUserUserTimelineCacheMax: { type: 'integer' },
		perRemoteUserUserTimelineCacheMax: { type: 'integer' },
		perUserHomeTimelineCacheMax: { type: 'integer' },
		perUserListTimelineCacheMax: { type: 'integer' },
		enableReactionsBuffering: { type: 'boolean' },
		notesPerOneAd: { type: 'integer' },
		silencedHosts: {
			type: 'array',
			nullable: true,
			items: {
				type: 'string',
			},
		},
		mediaSilencedHosts: {
			type: 'array',
			nullable: true,
			items: {
				type: 'string',
			},
		},
		summalyProxy: {
			type: 'string', nullable: true,
			description: '[Deprecated] Use "urlPreviewSummaryProxyUrl" instead.',
		},
		urlPreviewEnabled: { type: 'boolean' },
		urlPreviewAllowRedirect: { type: 'boolean' },
		urlPreviewTimeout: { type: 'integer' },
		urlPreviewMaximumContentLength: { type: 'integer' },
		urlPreviewRequireContentLength: { type: 'boolean' },
		urlPreviewUserAgent: { type: 'string', nullable: true },
		urlPreviewSummaryProxyUrl: { type: 'string', nullable: true },
		urlPreviewSensitiveList: {
			type: 'array', nullable: true,
			items: {
				type: 'string',
			}
		},
		federation: {
			type: 'string',
			enum: ['all', 'none', 'specified'],
		},
		federationHosts: {
			type: 'array',
			items: {
				type: 'string',
			},
		},
		deliverSuspendedSoftware: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					software: { type: 'string' },
					versionRange: { type: 'string' },
				},
				required: ['software', 'versionRange'],
			},
		},
		singleUserMode: { type: 'boolean' },
		ugcVisibilityForVisitor: {
			type: 'string',
			enum: ['all', 'local', 'none'],
		},
		proxyRemoteFiles: { type: 'boolean' },
		signToActivityPubGet: { type: 'boolean' },
		allowExternalApRedirect: { type: 'boolean' },
		enableRemoteNotesCleaning: { type: 'boolean' },
		remoteNotesCleaningExpiryDaysForEachNotes: { type: 'number' },
		remoteNotesCleaningMaxProcessingDurationInMinutes: { type: 'number' },
		showRoleBadgesOfRemoteUsers: { type: 'boolean' },
		// tempura: フォーク独自の設定
		youBlockedImageUrl: { type: 'string', nullable: true },
		enableLongIconUrl: { type: 'boolean' },
		longIconUrl: { type: 'string', nullable: true },
		backgroundImageUrls: { type: 'array', nullable: true },
		approvalRequiredForSignup: { type: 'boolean' },
		defaultRequireSigninToViewContents: { type: 'boolean' },
		openLlmModerationEnabled: { type: 'boolean' },
		openLlmModerationApiKey: { type: 'string', nullable: true },
		openLlmModerationIncludeRemote: { type: 'boolean' },
		openLlmModerationVisibilities: {
			type: 'array',
			items: {
				type: 'string',
				enum: ['public', 'public_non_ltl', 'home', 'followers', 'specified'],
			},
		},
		openLlmModerationApiUrl: { type: 'string', nullable: true },
		openLlmModerationModel: { type: 'string', nullable: true },
		objectStoragePrefixForRemote: { type: 'string', nullable: true },
		objectStorageCacheDays: { type: 'integer', nullable: true },
		enableLoginRiskDetection: { type: 'boolean' },
		loginRiskNotifyThreshold: { type: 'integer', minimum: 1, maximum: 1000 },
		loginRiskStepUpThreshold: { type: 'integer', minimum: 1, maximum: 1000 },
		loginRiskFlagUnverifiedUsers: { type: 'boolean' },
		loginRiskShowDetailsToUser: { type: 'boolean' },
		enableSignupIpRestriction: { type: 'boolean' },
		signupIpCountryMode: { type: 'string', enum: [...signupIpCountryModes] },
		signupIpCountries: { type: 'array', items: { type: 'string', minLength: 2, maxLength: 2 } },
		signupIpCountryAction: { type: 'string', enum: [...signupIpActions] },
		signupIpUnknownCountryAction: { type: 'string', enum: [...signupIpActions] },
		signupIpUntrustedIpAction: { type: 'string', enum: [...signupIpActions] },
		signupIpDataFailureMode: { type: 'string', enum: [...signupIpDataFailureModes] },
		signupIpTorAction: { type: 'string', enum: [...signupIpActions] },
		signupIpSpamhausDropAction: { type: 'string', enum: [...signupIpActions] },
		signupIpVpnAction: { type: 'string', enum: [...signupIpActions] },
		signupIpDatacenterAction: { type: 'string', enum: [...signupIpActions] },
		signupIpIcloudRelayAction: { type: 'string', enum: [...signupIpActions] },
		signupIpInviteBypassMode: { type: 'string', enum: [...signupIpInviteBypassModes] },
		signupIpInviteBypassTargets: { type: 'array', items: { type: 'string', enum: [...signupIpInviteBypassTargets] } },
		signupIpAllowlistCidrs: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 64 } },
		signupIpAllowlistAsns: { type: 'array', items: { type: 'integer', minimum: 1, maximum: 4294967295 } },
		signupIpLogRetentionDays: { type: 'integer', minimum: 1, maximum: 365 },
		emailWhitelist: { type: 'boolean' },
		blockMentionsFromUnfamiliarRemoteUsers: { type: 'boolean' },
		validateMinimumUsernameLength: { type: 'integer', minimum: 1, maximum: 20 },
		useHanaEntrance: { type: 'boolean' },
		hanaThemeColor: { type: 'string' },
		hanaThemeAltColor: { type: 'string' },
		hanaThemeWeakOpacity: { type: 'number' },
		hanaModeIcon: { type: 'string', nullable: true },
		hanaModeIconSize: { type: 'number' },
		hanaModeIconRadius: { type: 'number' },
		hanaModeBackground: { type: 'string', nullable: true },
		requireSignedApFetch: { type: 'boolean' },
		allowUnregisteredApSignerVerification: { type: 'boolean' },
		proxyAccountFollowMode: { type: 'string', enum: ['always', 'skipIfFollowed', 'disabled'] },
		...anonymousAccessFlagParamSchemas,
		customSplashText: { type: 'array', nullable: true, items: {
			type: 'string',
		} },
		offlinePageConfig: { type: 'string', nullable: true },
		defaultFollowedUsers: {
			type: 'array', nullable: true, items: {
				type: 'string',
				format: 'misskey:id',
			},
		},
		forciblyFollowedUsers: {
			type: 'array', nullable: true, items: {
				type: 'string',
				format: 'misskey:id',
			},
		},
		deeplFreeMode: { type: 'boolean' },
		deeplFreeInstance: { type: 'string', nullable: true },
		enableCpuModel: { type: 'boolean' },
		customCpuModel: { type: 'string', nullable: true },
		enableCpuCore: { type: 'boolean' },
		customCpuCore: { type: 'integer', nullable: true },
		enableMemTotal: { type: 'boolean' },
		customMemTotal: { type: 'integer', nullable: true },
		enableFsTotal: { type: 'boolean' },
		customFsTotal: { type: 'integer', nullable: true },
		secondsPerSignup: { type: 'integer' },
		fixedInviteCode: { type: 'string', nullable: true, maxLength: 128 },
		fixedInviteCodeRoleIds: {
			type: 'array',
			items: { type: 'string', format: 'misskey:id' },
			maxItems: 32,
		},
		signupPassphrase: { type: 'string', nullable: true, maxLength: 256 },
		entranceShowTimeLine: { type: 'boolean' },
		entranceShowFeatured: { type: 'boolean' },
		entranceShowEmojis: { type: 'boolean' },
		entranceSelectEmojis: { type: 'array', items: { type: 'string' } },
		entranceShowStats: { type: 'boolean' },
		entranceShowFederation: { type: 'boolean' },
		entranceShowDashboard: { type: 'boolean' },
		entranceShowSignup: { type: 'boolean' },
		entranceShowAnotherInstance: { type: 'boolean' },
		entranceShowSignin: { type: 'boolean' },
		entranceMarginLeft: { type: 'integer' },
		entranceMarginRight: { type: 'integer' },
		entranceMarginTop: { type: 'integer' },
		entranceMarginBottom: { type: 'integer' },
		llmUsageRetentionMonths: { type: 'integer', minimum: 0, maximum: 1200 },
		expectedLlmUsageRetentionMonths: { type: 'integer', minimum: 0, maximum: 1200 },
		expectedLlmUsageStartedAt: { type: 'string', maxLength: 64 },
		serverOpenAIEnabled: { type: 'boolean' },
		serverOpenAIApiKey: { type: 'string', nullable: true, maxLength: 1024 },
		serverOpenAIBaseURL: { type: 'string', nullable: true, maxLength: 512 },
		serverOpenAIModels: { type: 'string', nullable: false, maxLength: 512 },
		serverOpenAITemperature: { type: 'number', nullable: true },
		serverOpenAIMaxTokens: { type: 'integer', nullable: true, minimum: 1 },
		serverOpenAITopP: { type: 'number', nullable: true },
		serverOpenAIReasoningEffort: { type: 'string', nullable: true, maxLength: 64 },
		serverOpenAIExtraParams: { type: 'string', nullable: true, maxLength: 8192 },
		customCursorUrl: { type: 'string', nullable: true },
		customCursorPointerUrl: { type: 'string', nullable: true },
		customCursorTextUrl: { type: 'string', nullable: true },
		customCursorProgressUrl: { type: 'string', nullable: true },
		customCursorWaitUrl: { type: 'string', nullable: true },
		// Contact Form Settings
		enableContactForm: { type: 'boolean' },
		contactFormLimit: { type: 'integer', minimum: 1, maximum: 10 },
		contactFormRequireAuth: { type: 'boolean' },
		contactFormCategories: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					key: { type: 'string', maxLength: 64 },
					text: { type: 'string', maxLength: 256 },
					enabled: { type: 'boolean' },
					order: { type: 'integer', minimum: 1 },
					isDefault: { type: 'boolean' },
				},
				required: ['key', 'text', 'enabled', 'order', 'isDefault'],
			},
		},
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.meta)
		private serverSettings: MiMeta,

		@Inject(DI.rolesRepository)
		private rolesRepository: RolesRepository,

		private metaService: MetaService,
		private moderationLogService: ModerationLogService,
		private queueService: QueueService,
		private apiLoggerService: ApiLoggerService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const set = {} as Partial<MiMeta>;

			if (typeof ps.disableRegistration === 'boolean') {
				set.disableRegistration = ps.disableRegistration;
			}

			if (Array.isArray(ps.pinnedUsers)) {
				set.pinnedUsers = ps.pinnedUsers.filter(Boolean);
			}

			if (Array.isArray(ps.hiddenTags)) {
				set.hiddenTags = ps.hiddenTags.filter(Boolean);
			}

			if (Array.isArray(ps.blockedHosts)) {
				set.blockedHosts = normalizeHostList(ps.blockedHosts);
			}

			if (Array.isArray(ps.sensitiveWords)) {
				set.sensitiveWords = ps.sensitiveWords.filter(Boolean);
			}
			if (Array.isArray(ps.prohibitedWords)) {
				set.prohibitedWords = ps.prohibitedWords.filter(Boolean);
			}
			if (Array.isArray(ps.prohibitedWordsForNameOfUser)) {
				set.prohibitedWordsForNameOfUser = ps.prohibitedWordsForNameOfUser.filter(Boolean);
			}
			if (Array.isArray(ps.silencedHosts)) {
				let lastValue = '';
				set.silencedHosts = normalizeHostList(ps.silencedHosts).sort().filter((h) => {
					const lv = lastValue;
					lastValue = h;
					return h !== '' && h !== lv && !set.blockedHosts?.includes(h);
				});
			}
			if (Array.isArray(ps.mediaSilencedHosts)) {
				let lastValue = '';
				set.mediaSilencedHosts = normalizeHostList(ps.mediaSilencedHosts).sort().filter((h) => {
					const lv = lastValue;
					lastValue = h;
					return h !== '' && h !== lv && !set.blockedHosts?.includes(h);
				});
			}
			if (ps.themeColor !== undefined) {
				set.themeColor = ps.themeColor;
			}

			if (ps.mascotImageUrl !== undefined) {
				set.mascotImageUrl = ps.mascotImageUrl;
			}

			if (ps.bannerUrl !== undefined) {
				set.bannerUrl = ps.bannerUrl;
			}

			if (ps.iconUrl !== undefined) {
				set.iconUrl = ps.iconUrl;
			}

			if (ps.app192IconUrl !== undefined) {
				set.app192IconUrl = ps.app192IconUrl;
			}

			if (ps.app512IconUrl !== undefined) {
				set.app512IconUrl = ps.app512IconUrl;
			}

			if (ps.serverErrorImageUrl !== undefined) {
				set.serverErrorImageUrl = ps.serverErrorImageUrl;
			}

			if (ps.infoImageUrl !== undefined) {
				set.infoImageUrl = ps.infoImageUrl;
			}

			if (ps.notFoundImageUrl !== undefined) {
				set.notFoundImageUrl = ps.notFoundImageUrl;
			}

			if (ps.backgroundImageUrl !== undefined) {
				set.backgroundImageUrl = ps.backgroundImageUrl;
			}

			if (ps.logoImageUrl !== undefined) {
				set.logoImageUrl = ps.logoImageUrl;
			}

			if (ps.name !== undefined) {
				set.name = ps.name;
			}

			if (ps.shortName !== undefined) {
				set.shortName = ps.shortName;
			}

			if (ps.description !== undefined) {
				set.description = ps.description;
			}

			if (ps.defaultLightTheme !== undefined) {
				set.defaultLightTheme = ps.defaultLightTheme;
			}

			if (ps.defaultDarkTheme !== undefined) {
				set.defaultDarkTheme = ps.defaultDarkTheme;
			}

			if (ps.clientOptions !== undefined) {
				set.clientOptions = {
					...this.serverSettings.clientOptions,
					...ps.clientOptions,
				};
			}

			if (ps.recommendedClientPreferences !== undefined) {
				const keys = ps.recommendedClientPreferences.map(x => x.key);
				set.recommendedClientPreferences = ps.recommendedClientPreferences.filter((x, i) => keys.indexOf(x.key) === i);
			}

			if (ps.cacheRemoteFiles !== undefined) {
				set.cacheRemoteFiles = ps.cacheRemoteFiles;
			}

			if (ps.cacheRemoteSensitiveFiles !== undefined) {
				set.cacheRemoteSensitiveFiles = ps.cacheRemoteSensitiveFiles;
			}

			if (ps.emailRequiredForSignup !== undefined) {
				set.emailRequiredForSignup = ps.emailRequiredForSignup;
			}

			if (ps.enableHcaptcha !== undefined) {
				set.enableHcaptcha = ps.enableHcaptcha;
			}

			if (ps.hcaptchaSiteKey !== undefined) {
				set.hcaptchaSiteKey = ps.hcaptchaSiteKey;
			}

			if (ps.hcaptchaSecretKey !== undefined) {
				set.hcaptchaSecretKey = ps.hcaptchaSecretKey;
			}

			if (ps.enableMcaptcha !== undefined) {
				set.enableMcaptcha = ps.enableMcaptcha;
			}

			if (ps.mcaptchaSiteKey !== undefined) {
				set.mcaptchaSitekey = ps.mcaptchaSiteKey;
			}

			if (ps.mcaptchaInstanceUrl !== undefined) {
				set.mcaptchaInstanceUrl = ps.mcaptchaInstanceUrl;
			}

			if (ps.mcaptchaSecretKey !== undefined) {
				set.mcaptchaSecretKey = ps.mcaptchaSecretKey;
			}

			if (ps.enableRecaptcha !== undefined) {
				set.enableRecaptcha = ps.enableRecaptcha;
			}

			if (ps.recaptchaSiteKey !== undefined) {
				set.recaptchaSiteKey = ps.recaptchaSiteKey;
			}

			if (ps.recaptchaSecretKey !== undefined) {
				set.recaptchaSecretKey = ps.recaptchaSecretKey;
			}

			if (ps.enableTurnstile !== undefined) {
				set.enableTurnstile = ps.enableTurnstile;
			}

			if (ps.turnstileSiteKey !== undefined) {
				set.turnstileSiteKey = ps.turnstileSiteKey;
			}

			if (ps.turnstileSecretKey !== undefined) {
				set.turnstileSecretKey = ps.turnstileSecretKey;
			}

			if (ps.enableCap !== undefined) {
				set.enableCap = ps.enableCap;
			}

			if (ps.capSiteKey !== undefined) {
				set.capSiteKey = ps.capSiteKey;
			}

			if (ps.capSecretKey !== undefined) {
				set.capSecretKey = ps.capSecretKey;
			}

			if (ps.capInstanceUrl !== undefined) {
				set.capInstanceUrl = ps.capInstanceUrl;
			}

			if (ps.enableTestcaptcha !== undefined) {
				set.enableTestcaptcha = ps.enableTestcaptcha;
			}

			if (ps.googleAnalyticsMeasurementId !== undefined) {
				// 空文字列をnullにしたいので??は使わない
				// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
				set.googleAnalyticsMeasurementId = ps.googleAnalyticsMeasurementId || null;
			}

			if (ps.sensitiveMediaDetection !== undefined) {
				set.sensitiveMediaDetection = ps.sensitiveMediaDetection;
			}

			if (ps.sensitiveMediaDetectionSensitivity !== undefined) {
				set.sensitiveMediaDetectionSensitivity = ps.sensitiveMediaDetectionSensitivity;
			}

			if (ps.setSensitiveFlagAutomatically !== undefined) {
				set.setSensitiveFlagAutomatically = ps.setSensitiveFlagAutomatically;
			}

			if (ps.enableSensitiveMediaDetectionForVideos !== undefined) {
				set.enableSensitiveMediaDetectionForVideos = ps.enableSensitiveMediaDetectionForVideos;
			}

			if (ps.sensitiveMediaDetectionApiUrl !== undefined) {
				set.sensitiveMediaDetectionApiUrl = ps.sensitiveMediaDetectionApiUrl === '' ? null : ps.sensitiveMediaDetectionApiUrl;
			}

			if (ps.sensitiveMediaDetectionApiKey !== undefined) {
				set.sensitiveMediaDetectionApiKey = ps.sensitiveMediaDetectionApiKey === '' ? null : ps.sensitiveMediaDetectionApiKey;
			}

			if (ps.sensitiveMediaDetectionTimeout !== undefined) {
				set.sensitiveMediaDetectionTimeout = ps.sensitiveMediaDetectionTimeout;
			}

			if (ps.sensitiveMediaDetectionMaxImagesPerRequest !== undefined) {
				set.sensitiveMediaDetectionMaxImagesPerRequest = ps.sensitiveMediaDetectionMaxImagesPerRequest;
			}

			if (ps.maintainerName !== undefined) {
				set.maintainerName = ps.maintainerName;
			}

			if (ps.maintainerEmail !== undefined) {
				set.maintainerEmail = ps.maintainerEmail;
			}

			if (Array.isArray(ps.langs)) {
				set.langs = ps.langs.filter(Boolean);
			}

			if (ps.enableEmail !== undefined) {
				set.enableEmail = ps.enableEmail;
			}

			if (ps.email !== undefined) {
				set.email = ps.email;
			}

			if (ps.smtpSecure !== undefined) {
				set.smtpSecure = ps.smtpSecure;
			}

			if (ps.smtpHost !== undefined) {
				set.smtpHost = ps.smtpHost;
			}

			if (ps.smtpPort !== undefined) {
				set.smtpPort = ps.smtpPort;
			}

			if (ps.smtpUser !== undefined) {
				set.smtpUser = ps.smtpUser;
			}

			if (ps.smtpPass !== undefined) {
				set.smtpPass = ps.smtpPass;
			}

			if (ps.enableServiceWorker !== undefined) {
				set.enableServiceWorker = ps.enableServiceWorker;
			}

			if (ps.swPublicKey !== undefined) {
				set.swPublicKey = ps.swPublicKey;
			}

			if (ps.swPrivateKey !== undefined) {
				set.swPrivateKey = ps.swPrivateKey;
			}

			if (ps.tosUrl !== undefined) {
				set.termsOfServiceUrl = ps.tosUrl;
			}

			if (ps.repositoryUrl !== undefined) {
				set.repositoryUrl = URL.canParse(ps.repositoryUrl!) ? ps.repositoryUrl : null;
			}

			if (ps.feedbackUrl !== undefined) {
				set.feedbackUrl = ps.feedbackUrl;
			}

			if (ps.impressumUrl !== undefined) {
				set.impressumUrl = ps.impressumUrl;
			}

			if (ps.privacyPolicyUrl !== undefined) {
				set.privacyPolicyUrl = ps.privacyPolicyUrl;
			}

			if (ps.inquiryUrl !== undefined) {
				set.inquiryUrl = ps.inquiryUrl;
			}

			if (ps.useObjectStorage !== undefined) {
				set.useObjectStorage = ps.useObjectStorage;
			}

			if (ps.objectStorageBaseUrl !== undefined) {
				set.objectStorageBaseUrl = ps.objectStorageBaseUrl;
			}

			if (ps.objectStorageBucket !== undefined) {
				set.objectStorageBucket = ps.objectStorageBucket;
			}

			if (ps.objectStoragePrefix !== undefined) {
				set.objectStoragePrefix = ps.objectStoragePrefix;
			}

			if (ps.objectStorageEndpoint !== undefined) {
				set.objectStorageEndpoint = ps.objectStorageEndpoint;
			}

			if (ps.objectStorageRegion !== undefined) {
				set.objectStorageRegion = ps.objectStorageRegion;
			}

			if (ps.objectStoragePort !== undefined) {
				set.objectStoragePort = ps.objectStoragePort;
			}

			if (ps.objectStorageAccessKey !== undefined) {
				set.objectStorageAccessKey = ps.objectStorageAccessKey;
			}

			if (ps.objectStorageSecretKey !== undefined) {
				set.objectStorageSecretKey = ps.objectStorageSecretKey;
			}

			if (ps.objectStorageUseSSL !== undefined) {
				set.objectStorageUseSSL = ps.objectStorageUseSSL;
			}

			if (ps.objectStorageUseProxy !== undefined) {
				set.objectStorageUseProxy = ps.objectStorageUseProxy;
			}

			if (ps.objectStorageSetPublicRead !== undefined) {
				set.objectStorageSetPublicRead = ps.objectStorageSetPublicRead;
			}

			if (ps.objectStorageS3ForcePathStyle !== undefined) {
				set.objectStorageS3ForcePathStyle = ps.objectStorageS3ForcePathStyle;
			}

			if (ps.deeplAuthKey !== undefined) {
				if (ps.deeplAuthKey === '') {
					set.deeplAuthKey = null;
				} else {
					set.deeplAuthKey = ps.deeplAuthKey;
				}
			}

			if (ps.deeplIsPro !== undefined) {
				set.deeplIsPro = ps.deeplIsPro;
			}

			if (ps.enableIpLogging !== undefined) {
				set.enableIpLogging = ps.enableIpLogging;
			}

			if (ps.enableActiveEmailValidation !== undefined) {
				set.enableActiveEmailValidation = ps.enableActiveEmailValidation;
			}

			if (ps.enableVerifymailApi !== undefined) {
				set.enableVerifymailApi = ps.enableVerifymailApi;
			}

			if (ps.verifymailAuthKey !== undefined) {
				if (ps.verifymailAuthKey === '') {
					set.verifymailAuthKey = null;
				} else {
					set.verifymailAuthKey = ps.verifymailAuthKey;
				}
			}

			if (ps.enableTruemailApi !== undefined) {
				set.enableTruemailApi = ps.enableTruemailApi;
			}

			if (ps.truemailInstance !== undefined) {
				if (ps.truemailInstance === '') {
					set.truemailInstance = null;
				} else {
					set.truemailInstance = ps.truemailInstance;
				}
			}

			if (ps.truemailAuthKey !== undefined) {
				if (ps.truemailAuthKey === '') {
					set.truemailAuthKey = null;
				} else {
					set.truemailAuthKey = ps.truemailAuthKey;
				}
			}

			if (ps.enableChartsForRemoteUser !== undefined) {
				set.enableChartsForRemoteUser = ps.enableChartsForRemoteUser;
			}

			if (ps.enableChartsForFederatedInstances !== undefined) {
				set.enableChartsForFederatedInstances = ps.enableChartsForFederatedInstances;
			}

			if (ps.enableStatsForFederatedInstances !== undefined) {
				set.enableStatsForFederatedInstances = ps.enableStatsForFederatedInstances;
			}

			if (ps.enableServerMachineStats !== undefined) {
				set.enableServerMachineStats = ps.enableServerMachineStats;
			}

			if (ps.enableIdenticonGeneration !== undefined) {
				set.enableIdenticonGeneration = ps.enableIdenticonGeneration;
			}

			if (ps.serverRules !== undefined) {
				set.serverRules = ps.serverRules;
			}

			if (ps.preservedUsernames !== undefined) {
				set.preservedUsernames = ps.preservedUsernames;
			}

			if (ps.manifestJsonOverride !== undefined) {
				set.manifestJsonOverride = ps.manifestJsonOverride;
			}

			if (ps.enableFanoutTimeline !== undefined) {
				set.enableFanoutTimeline = ps.enableFanoutTimeline;
			}

			if (ps.enableFanoutTimelineDbFallback !== undefined) {
				set.enableFanoutTimelineDbFallback = ps.enableFanoutTimelineDbFallback;
			}

			if (ps.perLocalUserUserTimelineCacheMax !== undefined) {
				set.perLocalUserUserTimelineCacheMax = ps.perLocalUserUserTimelineCacheMax;
			}

			if (ps.perRemoteUserUserTimelineCacheMax !== undefined) {
				set.perRemoteUserUserTimelineCacheMax = ps.perRemoteUserUserTimelineCacheMax;
			}

			if (ps.perUserHomeTimelineCacheMax !== undefined) {
				set.perUserHomeTimelineCacheMax = ps.perUserHomeTimelineCacheMax;
			}

			if (ps.perUserListTimelineCacheMax !== undefined) {
				set.perUserListTimelineCacheMax = ps.perUserListTimelineCacheMax;
			}

			if (ps.enableReactionsBuffering !== undefined) {
				set.enableReactionsBuffering = ps.enableReactionsBuffering;
			}

			if (ps.notesPerOneAd !== undefined) {
				set.notesPerOneAd = ps.notesPerOneAd;
			}

			if (ps.bannedEmailDomains !== undefined) {
				set.bannedEmailDomains = ps.bannedEmailDomains;
			}

			if (ps.urlPreviewEnabled !== undefined) {
				set.urlPreviewEnabled = ps.urlPreviewEnabled;
			}

			if (ps.urlPreviewAllowRedirect !== undefined) {
				set.urlPreviewAllowRedirect = ps.urlPreviewAllowRedirect;
			}

			if (ps.urlPreviewTimeout !== undefined) {
				set.urlPreviewTimeout = ps.urlPreviewTimeout;
			}

			if (ps.urlPreviewMaximumContentLength !== undefined) {
				set.urlPreviewMaximumContentLength = ps.urlPreviewMaximumContentLength;
			}

			if (ps.urlPreviewRequireContentLength !== undefined) {
				set.urlPreviewRequireContentLength = ps.urlPreviewRequireContentLength;
			}

			if (ps.urlPreviewUserAgent !== undefined) {
				const value = (ps.urlPreviewUserAgent ?? '').trim();
				set.urlPreviewUserAgent = value === '' ? null : ps.urlPreviewUserAgent;
			}

			if (ps.summalyProxy !== undefined || ps.urlPreviewSummaryProxyUrl !== undefined) {
				const value = ((ps.urlPreviewSummaryProxyUrl ?? ps.summalyProxy) ?? '').trim();
				set.urlPreviewSummaryProxyUrl = value === '' ? null : value;
			}

			if (Array.isArray(ps.urlPreviewSensitiveList)) {
				set.urlPreviewSensitiveList = ps.urlPreviewSensitiveList.filter(Boolean);
			}

			if (ps.federation !== undefined) {
				set.federation = ps.federation;
			}

			if (ps.deliverSuspendedSoftware !== undefined) {
				set.deliverSuspendedSoftware = ps.deliverSuspendedSoftware;
			}

			if (Array.isArray(ps.federationHosts)) {
				set.federationHosts = normalizeHostList(ps.federationHosts);
			}

			if (ps.singleUserMode !== undefined) {
				set.singleUserMode = ps.singleUserMode;
			}

			if (ps.ugcVisibilityForVisitor !== undefined) {
				set.ugcVisibilityForVisitor = ps.ugcVisibilityForVisitor;
			}

			if (ps.proxyRemoteFiles !== undefined) {
				set.proxyRemoteFiles = ps.proxyRemoteFiles;
			}

			if (ps.signToActivityPubGet !== undefined) {
				set.signToActivityPubGet = ps.signToActivityPubGet;
			}

			if (ps.allowExternalApRedirect !== undefined) {
				set.allowExternalApRedirect = ps.allowExternalApRedirect;
			}

			if (ps.enableRemoteNotesCleaning !== undefined) {
				set.enableRemoteNotesCleaning = ps.enableRemoteNotesCleaning;
			}

			if (ps.remoteNotesCleaningExpiryDaysForEachNotes !== undefined) {
				set.remoteNotesCleaningExpiryDaysForEachNotes = ps.remoteNotesCleaningExpiryDaysForEachNotes;
			}

			if (ps.remoteNotesCleaningMaxProcessingDurationInMinutes !== undefined) {
				set.remoteNotesCleaningMaxProcessingDurationInMinutes = ps.remoteNotesCleaningMaxProcessingDurationInMinutes;
			}

			if (ps.showRoleBadgesOfRemoteUsers !== undefined) {
				set.showRoleBadgesOfRemoteUsers = ps.showRoleBadgesOfRemoteUsers;
			}

			// tempura: フォーク独自の設定

			if (ps.enableLongIconUrl !== undefined) {
				set.enableLongIconUrl = ps.enableLongIconUrl;
			}

			if (ps.longIconUrl !== undefined) {
				set.longIconUrl = ps.longIconUrl;
			}

			if (ps.youBlockedImageUrl !== undefined) {
				set.youBlockedImageUrl = ps.youBlockedImageUrl;
			}

			if (ps.backgroundImageUrls !== undefined) {
				set.backgroundImageUrls = ps.backgroundImageUrls ?? [];
			}

			if (ps.approvalRequiredForSignup !== undefined) {
				set.approvalRequiredForSignup = ps.approvalRequiredForSignup;
			}

			if (ps.defaultRequireSigninToViewContents !== undefined) {
				set.defaultRequireSigninToViewContents = ps.defaultRequireSigninToViewContents;
			}

			if (ps.openLlmModerationEnabled !== undefined) {
				set.openLlmModerationEnabled = ps.openLlmModerationEnabled;
			}

			if (ps.openLlmModerationApiKey !== undefined) {
				if (ps.openLlmModerationApiKey === '') {
					set.openLlmModerationApiKey = null;
				} else {
					set.openLlmModerationApiKey = ps.openLlmModerationApiKey;
				}
			}

			if (ps.openLlmModerationIncludeRemote !== undefined) {
				set.openLlmModerationIncludeRemote = ps.openLlmModerationIncludeRemote;
			}

			if (ps.openLlmModerationVisibilities !== undefined) {
				set.openLlmModerationVisibilities = ps.openLlmModerationVisibilities;
			}

			if (ps.openLlmModerationApiUrl !== undefined) {
				const trimmed = ps.openLlmModerationApiUrl?.trim() ?? '';
				set.openLlmModerationApiUrl = trimmed === '' ? null : trimmed;
			}

			if (ps.openLlmModerationModel !== undefined) {
				const trimmed = ps.openLlmModerationModel?.trim() ?? '';
				set.openLlmModerationModel = trimmed === '' ? null : trimmed;
			}

			if (ps.objectStoragePrefixForRemote !== undefined) {
				set.objectStoragePrefixForRemote = ps.objectStoragePrefixForRemote;
			}

			if (ps.objectStorageCacheDays !== undefined) {
				set.objectStorageCacheDays = ps.objectStorageCacheDays;
			}

			if (ps.enableLoginRiskDetection !== undefined) {
				set.enableLoginRiskDetection = ps.enableLoginRiskDetection;
			}

			if (ps.loginRiskNotifyThreshold !== undefined) {
				set.loginRiskNotifyThreshold = ps.loginRiskNotifyThreshold;
			}

			if (ps.loginRiskStepUpThreshold !== undefined) {
				set.loginRiskStepUpThreshold = ps.loginRiskStepUpThreshold;
			}

			if (ps.loginRiskNotifyThreshold !== undefined || ps.loginRiskStepUpThreshold !== undefined) {
				const notify = set.loginRiskNotifyThreshold ?? this.serverSettings.loginRiskNotifyThreshold;
				const stepUp = set.loginRiskStepUpThreshold ?? this.serverSettings.loginRiskStepUpThreshold;
				if (notify >= stepUp) {
					throw new ApiError(meta.errors.invalidLoginRiskThresholds);
				}
			}

			if (ps.loginRiskFlagUnverifiedUsers !== undefined) {
				set.loginRiskFlagUnverifiedUsers = ps.loginRiskFlagUnverifiedUsers;
			}

			if (ps.loginRiskShowDetailsToUser !== undefined) {
				set.loginRiskShowDetailsToUser = ps.loginRiskShowDetailsToUser;
			}

			if (ps.enableSignupIpRestriction !== undefined) {
				set.enableSignupIpRestriction = ps.enableSignupIpRestriction;
			}

			if (ps.signupIpCountryMode !== undefined) {
				set.signupIpCountryMode = ps.signupIpCountryMode;
			}

			if (ps.signupIpCountries !== undefined) {
				const normalized = [...new Set(ps.signupIpCountries.map(c => c.trim().toUpperCase()))];
				if (normalized.some(c => !isValidCountryCode(c))) {
					throw new ApiError(meta.errors.invalidSignupIpCountries);
				}
				set.signupIpCountries = normalized;
			}

			if (ps.signupIpCountryAction !== undefined) {
				set.signupIpCountryAction = ps.signupIpCountryAction;
			}

			if (ps.enableSignupIpRestriction !== undefined || ps.signupIpCountryMode !== undefined || ps.signupIpCountries !== undefined) {
				const enabled = set.enableSignupIpRestriction ?? this.serverSettings.enableSignupIpRestriction;
				const countryMode = set.signupIpCountryMode ?? this.serverSettings.signupIpCountryMode;
				const countries = set.signupIpCountries ?? this.serverSettings.signupIpCountries;
				if (enabled && countryMode === 'allowlist' && countries.length === 0) {
					throw new ApiError(meta.errors.emptySignupIpCountryAllowlist);
				}
			}

			if (ps.signupIpUnknownCountryAction !== undefined) {
				set.signupIpUnknownCountryAction = ps.signupIpUnknownCountryAction;
			}

			if (ps.signupIpUntrustedIpAction !== undefined) {
				set.signupIpUntrustedIpAction = ps.signupIpUntrustedIpAction;
			}

			if (ps.signupIpDataFailureMode !== undefined) {
				set.signupIpDataFailureMode = ps.signupIpDataFailureMode;
			}

			if (ps.signupIpTorAction !== undefined) {
				set.signupIpTorAction = ps.signupIpTorAction;
			}

			if (ps.signupIpSpamhausDropAction !== undefined) {
				set.signupIpSpamhausDropAction = ps.signupIpSpamhausDropAction;
			}

			if (ps.signupIpVpnAction !== undefined) {
				set.signupIpVpnAction = ps.signupIpVpnAction;
			}

			if (ps.signupIpDatacenterAction !== undefined) {
				set.signupIpDatacenterAction = ps.signupIpDatacenterAction;
			}

			if (ps.signupIpIcloudRelayAction !== undefined) {
				set.signupIpIcloudRelayAction = ps.signupIpIcloudRelayAction;
			}

			if (ps.signupIpInviteBypassMode !== undefined) {
				set.signupIpInviteBypassMode = ps.signupIpInviteBypassMode;
			}

			if (ps.signupIpInviteBypassTargets !== undefined) {
				set.signupIpInviteBypassTargets = [...new Set(ps.signupIpInviteBypassTargets)];
			}

			if (ps.signupIpAllowlistCidrs !== undefined) {
				const normalized = [...new Set(ps.signupIpAllowlistCidrs.map(c => c.trim()).filter(c => c.length > 0))];
				if (normalized.some(c => !isValidCidrOrIp(c))) {
					throw new ApiError(meta.errors.invalidSignupIpCidrs);
				}
				set.signupIpAllowlistCidrs = normalized;
			}

			if (ps.signupIpAllowlistAsns !== undefined) {
				set.signupIpAllowlistAsns = [...new Set(ps.signupIpAllowlistAsns)];
			}

			if (ps.signupIpLogRetentionDays !== undefined) {
				set.signupIpLogRetentionDays = ps.signupIpLogRetentionDays;
			}

			if (ps.emailWhitelist !== undefined) {
				set.emailWhitelist = ps.emailWhitelist;
			}

			if (ps.requireSignedApFetch !== undefined) {
				set.requireSignedApFetch = ps.requireSignedApFetch;
			}

			if (ps.allowUnregisteredApSignerVerification !== undefined) {
				set.allowUnregisteredApSignerVerification = ps.allowUnregisteredApSignerVerification;
			}

			if (ps.proxyAccountFollowMode !== undefined) {
				set.proxyAccountFollowMode = ps.proxyAccountFollowMode;
			}

			applyAnonymousAccessFlagUpdates(set, ps);

			if (Array.isArray(ps.customSplashText)) {
				set.customSplashText = ps.customSplashText.filter(Boolean);
			}

			if (ps.offlinePageConfig !== undefined) {
				set.offlinePageConfig = ps.offlinePageConfig;
			}

			if (ps.blockMentionsFromUnfamiliarRemoteUsers !== undefined) {
				set.blockMentionsFromUnfamiliarRemoteUsers = ps.blockMentionsFromUnfamiliarRemoteUsers;
			}

			if (ps.validateMinimumUsernameLength !== undefined) {
				set.validateMinimumUsernameLength = ps.validateMinimumUsernameLength;
			}

			if (ps.useHanaEntrance !== undefined) {
				set.useHanaEntrance = ps.useHanaEntrance;
			}

			if (ps.hanaThemeColor !== undefined) {
				set.hanaThemeColor = ps.hanaThemeColor;
			}

			if (ps.hanaThemeAltColor !== undefined) {
				set.hanaThemeAltColor = ps.hanaThemeAltColor;
			}

			if (ps.hanaThemeWeakOpacity !== undefined) {
				set.hanaThemeWeakOpacity = ps.hanaThemeWeakOpacity;
			}

			if (ps.hanaModeIcon !== undefined) {
				set.hanaModeIcon = ps.hanaModeIcon;
			}

			if (ps.hanaModeIconSize !== undefined) {
				set.hanaModeIconSize = ps.hanaModeIconSize;
			}

			if (ps.hanaModeIconRadius !== undefined) {
				set.hanaModeIconRadius = ps.hanaModeIconRadius;
			}

			if (ps.hanaModeBackground !== undefined) {
				set.hanaModeBackground = ps.hanaModeBackground;
			}

			if (Array.isArray(ps.defaultFollowedUsers)) {
				if (ps.defaultFollowedUsers.some(x => this.serverSettings.forciblyFollowedUsers.includes(x) || ps.forciblyFollowedUsers?.includes(x))) {
					throw new ApiError(meta.errors.followedUserDuplicated);
				}

				set.defaultFollowedUsers = ps.defaultFollowedUsers.filter(Boolean);
			}

			if (Array.isArray(ps.forciblyFollowedUsers)) {
				if (ps.forciblyFollowedUsers.some(x => this.serverSettings.defaultFollowedUsers.includes(x) || ps.defaultFollowedUsers?.includes(x))) {
					throw new ApiError(meta.errors.followedUserDuplicated);
				}

				set.forciblyFollowedUsers = ps.forciblyFollowedUsers.filter(Boolean);
			}

			if (ps.deeplFreeMode !== undefined) {
				set.deeplFreeMode = ps.deeplFreeMode;
			}

			if (ps.deeplFreeInstance !== undefined) {
				if (ps.deeplFreeInstance === '') {
					set.deeplFreeInstance = null;
				} else {
					set.deeplFreeInstance = ps.deeplFreeInstance;
				}
			}

			if (ps.enableCpuModel !== undefined) {
				set.enableCpuModel = ps.enableCpuModel;
			}

			if (ps.customCpuModel !== undefined) {
				set.customCpuModel = ps.customCpuModel;
			}

			if (ps.enableCpuCore !== undefined) {
				set.enableCpuCore = ps.enableCpuCore;
			}

			if (ps.customCpuCore !== undefined) {
				set.customCpuCore = ps.customCpuCore;
			}

			if (ps.enableMemTotal !== undefined) {
				set.enableMemTotal = ps.enableMemTotal;
			}

			if (ps.customMemTotal !== undefined) {
				set.customMemTotal = ps.customMemTotal;
			}

			if (ps.enableFsTotal !== undefined) {
				set.enableFsTotal = ps.enableFsTotal;
			}

			if (ps.customFsTotal !== undefined) {
				set.customFsTotal = ps.customFsTotal;
			}

			if (ps.secondsPerSignup !== undefined) {
				set.secondsPerSignup = ps.secondsPerSignup;
			}

			if (ps.fixedInviteCode !== undefined) {
				// 招待コードの入力欄は前後の空白を除いて照合するため、保存時にも除いておく
				const fixedInviteCode = ps.fixedInviteCode?.trim() ?? null;
				set.fixedInviteCode = fixedInviteCode === '' ? null : fixedInviteCode;
			}

			if (ps.fixedInviteCodeRoleIds !== undefined) {
				const roleIds = [...new Set(ps.fixedInviteCodeRoleIds)];
				if (roleIds.length > 0) {
					const roles = await this.rolesRepository.findBy({
						id: In(roleIds),
					});
					if (roles.length !== roleIds.length) {
						throw new ApiError(meta.errors.noSuchRole);
					}
					if (roles.some(role => role.target !== 'manual')) {
						throw new ApiError(meta.errors.roleNotAssignable);
					}
				}
				set.fixedInviteCodeRoleIds = roleIds;
			}

			if (ps.signupPassphrase !== undefined) {
				// 正規化して空になる合言葉 (空白のみ等) は無効扱いにする
				set.signupPassphrase = (ps.signupPassphrase != null && normalizeSignupPassphrase(ps.signupPassphrase) === '')
					? null
					: ps.signupPassphrase;
			}

			if (ps.entranceShowTimeLine !== undefined) {
				set.entranceShowTimeLine = ps.entranceShowTimeLine;
			}

			if (ps.entranceShowFeatured !== undefined) {
				set.entranceShowFeatured = ps.entranceShowFeatured;
			}

			if (ps.entranceShowEmojis !== undefined) {
				set.entranceShowEmojis = ps.entranceShowEmojis;
			}

			if (Array.isArray(ps.entranceSelectEmojis)) {
				set.entranceSelectEmojis = ps.entranceSelectEmojis;
			}

			if (ps.entranceShowStats !== undefined) {
				set.entranceShowStats = ps.entranceShowStats;
			}

			if (ps.entranceShowFederation !== undefined) {
				set.entranceShowFederation = ps.entranceShowFederation;
			}

			if (ps.entranceShowDashboard !== undefined) {
				set.entranceShowDashboard = ps.entranceShowDashboard;
			}

			if (ps.entranceShowSignup !== undefined) {
				set.entranceShowSignup = ps.entranceShowSignup;
			}

			if (ps.entranceShowAnotherInstance !== undefined) {
				set.entranceShowAnotherInstance = ps.entranceShowAnotherInstance;
			}

			if (ps.entranceShowSignin !== undefined) {
				set.entranceShowSignin = ps.entranceShowSignin;
			}

			if (ps.entranceMarginLeft !== undefined) {
				set.entranceMarginLeft = ps.entranceMarginLeft;
			}

			if (ps.entranceMarginRight !== undefined) {
				set.entranceMarginRight = ps.entranceMarginRight;
			}

			if (ps.entranceMarginTop !== undefined) {
				set.entranceMarginTop = ps.entranceMarginTop;
			}

			if (ps.entranceMarginBottom !== undefined) {
				set.entranceMarginBottom = ps.entranceMarginBottom;
			}

			if (ps.llmUsageRetentionMonths !== undefined) {
				set.llmUsageRetentionMonths = ps.llmUsageRetentionMonths;
			}

			if (ps.serverOpenAIEnabled !== undefined) {
				set.serverOpenAIEnabled = ps.serverOpenAIEnabled;
			}

			if (ps.serverOpenAIApiKey !== undefined) {
				set.serverOpenAIApiKey = ps.serverOpenAIApiKey;
			}

			if (ps.serverOpenAIBaseURL !== undefined) {
				set.serverOpenAIBaseURL = ps.serverOpenAIBaseURL;
			}

			if (ps.serverOpenAIModels !== undefined) {
				set.serverOpenAIModels = ps.serverOpenAIModels;
			}

			if (ps.serverOpenAITemperature !== undefined) {
				set.serverOpenAITemperature = ps.serverOpenAITemperature;
			}

			if (ps.serverOpenAIMaxTokens !== undefined) {
				set.serverOpenAIMaxTokens = ps.serverOpenAIMaxTokens;
			}

			if (ps.serverOpenAITopP !== undefined) {
				set.serverOpenAITopP = ps.serverOpenAITopP;
			}

			if (ps.serverOpenAIReasoningEffort !== undefined) {
				set.serverOpenAIReasoningEffort = ps.serverOpenAIReasoningEffort;
			}

			if (ps.serverOpenAIExtraParams !== undefined) {
				if (!parseOpenAiCompatibleLlmExtraParamsJson(ps.serverOpenAIExtraParams).ok) {
					throw new ApiError(meta.errors.invalidServerOpenAIExtraParams);
				}
				set.serverOpenAIExtraParams = ps.serverOpenAIExtraParams;
			}

			if (ps.customCursorUrl !== undefined) {
				set.customCursorUrl = ps.customCursorUrl;
			}

			if (ps.customCursorPointerUrl !== undefined) {
				set.customCursorPointerUrl = ps.customCursorPointerUrl;
			}

			if (ps.customCursorTextUrl !== undefined) {
				set.customCursorTextUrl = ps.customCursorTextUrl;
			}

			if (ps.customCursorProgressUrl !== undefined) {
				set.customCursorProgressUrl = ps.customCursorProgressUrl;
			}

			if (ps.customCursorWaitUrl !== undefined) {
				set.customCursorWaitUrl = ps.customCursorWaitUrl;
			}

			if (ps.enableContactForm !== undefined) {
				set.enableContactForm = ps.enableContactForm;
			}

			if (ps.contactFormLimit !== undefined) {
				set.contactFormLimit = ps.contactFormLimit;
			}

			if (ps.contactFormRequireAuth !== undefined) {
				set.contactFormRequireAuth = ps.contactFormRequireAuth;
			}

			if (ps.contactFormCategories !== undefined) {
				// Validate contactFormCategories array
				if (Array.isArray(ps.contactFormCategories)) {
					// Check for duplicate keys
					const keys = ps.contactFormCategories.map(cat => cat.key);
					const uniqueKeys = new Set(keys);
					if (keys.length !== uniqueKeys.size) {
						throw new Error('Duplicate category keys are not allowed');
					}

					// Check for multiple default categories
					const defaultCategories = ps.contactFormCategories.filter(cat => cat.isDefault);
					if (defaultCategories.length > 1) {
						throw new Error('Only one category can be set as default');
					}

					// Ensure at least one category exists and has a default
					if (ps.contactFormCategories.length > 0 && defaultCategories.length === 0) {
						throw new Error('At least one category must be set as default');
					}
				}

				set.contactFormCategories = ps.contactFormCategories;
			}

			const before = await this.metaService.fetch(true);
			const expectsLlmUsageRetention = ps.expectedLlmUsageRetentionMonths !== undefined || ps.expectedLlmUsageStartedAt !== undefined;
			if (expectsLlmUsageRetention && (ps.expectedLlmUsageRetentionMonths === undefined || ps.expectedLlmUsageStartedAt === undefined)) {
				throw new ApiError(meta.errors.conflictingLlmUsageRetention);
			}

			try {
				await this.metaService.update(set, expectsLlmUsageRetention ? {
					llmUsageRetentionMonths: ps.expectedLlmUsageRetentionMonths,
					llmUsageStartedAt: new Date(ps.expectedLlmUsageStartedAt as string),
				} : undefined);
			} catch (error) {
				if (error instanceof MetaUpdateConflictError) {
					throw new ApiError(meta.errors.conflictingLlmUsageRetention);
				}
				throw error;
			}

			const after = await this.metaService.fetch(true);

			// 接続先 ID 用の非公開鍵や CAPTCHA のシークレットキーは監査ログにも残さない
			const { serverOpenAIDestinationKey: _beforeKey, capSecretKey: _beforeCapSecretKey, ...beforeForLog } = before;
			const { serverOpenAIDestinationKey: _afterKey, capSecretKey: _afterCapSecretKey, ...afterForLog } = after;
			this.moderationLogService.log(me, 'updateServerSettings', {
				before: beforeForLog,
				after: afterForLog,
			});

			// 無効から有効に切り替えたら、03:30 を待たずにデータを取得する。失敗しても設定の更新は成功させる
			const wasIpIntelEnabled = before.enableLoginRiskDetection || before.enableSignupIpRestriction;
			const isIpIntelEnabled = after.enableLoginRiskDetection || after.enableSignupIpRestriction;
			if ((!wasIpIntelEnabled && isIpIntelEnabled) || (!before.enableSignupIpRestriction && after.enableSignupIpRestriction)) {
				try {
					await this.queueService.systemQueue.add('updateIpIntelligence', {}, {
						jobId: 'updateIpIntelligence-oneshot',
						removeOnComplete: true,
						removeOnFail: true,
					});
				} catch (err) {
					this.apiLoggerService.logger.warn(`failed to enqueue the IP intelligence update: ${err}`);
				}
			}
		});
	}
}
