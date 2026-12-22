/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MetaService } from '@/core/MetaService.js';
import type { Config } from '@/config.js';
import { DI } from '@/di-symbols.js';
import { DEFAULT_POLICIES } from '@/core/RoleService.js';
import { SystemAccountService } from '@/core/SystemAccountService.js';
import { anonymousAccessFlagResponseSchemas, anonymousAccessSettingMetadataSchema, extractAnonymousAccessFlagValues, getAnonymousAccessSettingMetadata } from '@/misc/anonymous-access-settings.js';
import { providedClientExtensionsRevision } from '@/misc/provided-client-extensions.js';

const DEFAULT_OPEN_LLM_MODERATION_VISIBILITIES = [
	'public',
	'public_non_ltl',
	'home',
	'followers',
	'specified',
] as const;

export const meta = {
	tags: ['meta'],

	requireCredential: true,
	requireAdmin: true,
	kind: 'read:admin:meta',

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			cacheRemoteFiles: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			cacheRemoteSensitiveFiles: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			emailRequiredForSignup: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			enableHcaptcha: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			hcaptchaSiteKey: {
				type: 'string',
				optional: false, nullable: true,
			},
			enableMcaptcha: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			mcaptchaSiteKey: {
				type: 'string',
				optional: false, nullable: true,
			},
			mcaptchaInstanceUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			enableRecaptcha: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			recaptchaSiteKey: {
				type: 'string',
				optional: false, nullable: true,
			},
			enableTurnstile: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			turnstileSiteKey: {
				type: 'string',
				optional: false, nullable: true,
			},
			enableCap: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			capSiteKey: {
				type: 'string',
				optional: false, nullable: true,
			},
			capInstanceUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			enableTestcaptcha: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			googleAnalyticsMeasurementId: {
				type: 'string',
				optional: false, nullable: true,
			},
			swPublickey: {
				type: 'string',
				optional: false, nullable: true,
			},
			mascotImageUrl: {
				type: 'string',
				optional: false, nullable: true,
				default: '/assets/ai.png',
			},
			bannerUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			serverErrorImageUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			infoImageUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			notFoundImageUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			iconUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			app192IconUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			app512IconUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			enableEmail: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			enableServiceWorker: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			translatorAvailable: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			silencedHosts: {
				type: 'array',
				optional: true,
				nullable: false,
				items: {
					type: 'string',
					optional: false,
					nullable: false,
				},
			},
			mediaSilencedHosts: {
				type: 'array',
				optional: false,
				nullable: false,
				items: {
					type: 'string',
					optional: false,
					nullable: false,
				},
			},
			pinnedUsers: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'string',
				},
			},
			hiddenTags: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'string',
				},
			},
			blockedHosts: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'string',
				},
			},
			sensitiveWords: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'string',
				},
			},
			prohibitedWords: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'string',
				},
			},
			prohibitedWordsForNameOfUser: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'string',
				},
			},
			bannedEmailDomains: {
				type: 'array',
				optional: true, nullable: false,
				items: {
					type: 'string',
					optional: false, nullable: false,
				},
			},
			preservedUsernames: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'string',
				},
			},
			hcaptchaSecretKey: {
				type: 'string',
				optional: false, nullable: true,
			},
			mcaptchaSecretKey: {
				type: 'string',
				optional: false, nullable: true,
			},
			recaptchaSecretKey: {
				type: 'string',
				optional: false, nullable: true,
			},
			turnstileSecretKey: {
				type: 'string',
				optional: false, nullable: true,
			},
			capSecretKey: {
				type: 'string',
				optional: false, nullable: true,
			},
			sensitiveMediaDetection: {
				type: 'string',
				optional: false, nullable: false,
				enum: ['none', 'all', 'local', 'remote'],
			},
			sensitiveMediaDetectionSensitivity: {
				type: 'string',
				optional: false, nullable: false,
				enum: ['medium', 'low', 'high', 'veryLow', 'veryHigh'],
			},
			setSensitiveFlagAutomatically: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			enableSensitiveMediaDetectionForVideos: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			sensitiveMediaDetectionApiUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			sensitiveMediaDetectionApiKey: {
				type: 'string',
				optional: false, nullable: true,
			},
			sensitiveMediaDetectionTimeout: {
				type: 'number',
				optional: false, nullable: false,
			},
			sensitiveMediaDetectionMaxImagesPerRequest: {
				type: 'number',
				optional: false, nullable: false,
			},
			proxyAccountId: {
				type: 'string',
				optional: false, nullable: false,
				format: 'id',
			},
			rootUserId: {
				type: 'string',
				optional: false, nullable: true,
				format: 'id',
			},
			email: {
				type: 'string',
				optional: false, nullable: true,
			},
			smtpSecure: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			smtpHost: {
				type: 'string',
				optional: false, nullable: true,
			},
			smtpPort: {
				type: 'number',
				optional: false, nullable: true,
			},
			smtpUser: {
				type: 'string',
				optional: false, nullable: true,
			},
			smtpPass: {
				type: 'string',
				optional: false, nullable: true,
			},
			swPrivateKey: {
				type: 'string',
				optional: false, nullable: true,
			},
			useObjectStorage: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			objectStorageBaseUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			objectStorageBucket: {
				type: 'string',
				optional: false, nullable: true,
			},
			objectStoragePrefix: {
				type: 'string',
				optional: false, nullable: true,
			},
			objectStorageEndpoint: {
				type: 'string',
				optional: false, nullable: true,
			},
			objectStorageRegion: {
				type: 'string',
				optional: false, nullable: true,
			},
			objectStoragePort: {
				type: 'number',
				optional: false, nullable: true,
			},
			objectStorageAccessKey: {
				type: 'string',
				optional: false, nullable: true,
			},
			objectStorageSecretKey: {
				type: 'string',
				optional: false, nullable: true,
			},
			objectStorageUseSSL: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			objectStorageUseProxy: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			objectStorageSetPublicRead: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			enableIpLogging: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			enableActiveEmailValidation: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			enableVerifymailApi: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			verifymailAuthKey: {
				type: 'string',
				optional: false, nullable: true,
			},
			enableTruemailApi: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			truemailInstance: {
				type: 'string',
				optional: false, nullable: true,
			},
			truemailAuthKey: {
				type: 'string',
				optional: false, nullable: true,
			},
			emailValidationPrivacyRelayAction: {
				type: 'string',
				enum: ['allow', 'logOnly', 'requireApproval', 'block'],
				optional: false, nullable: false,
			},
			emailValidationRoleAccountAction: {
				type: 'string',
				enum: ['allow', 'logOnly', 'requireApproval', 'block'],
				optional: false, nullable: false,
			},
			emailValidationDnsFailureAction: {
				type: 'string',
				enum: ['allow', 'logOnly', 'requireApproval', 'block'],
				optional: false, nullable: false,
			},
			emailValidationSmtpCatchAllAction: {
				type: 'string',
				enum: ['allow', 'logOnly', 'requireApproval', 'block'],
				optional: false, nullable: false,
			},
			emailValidationSmtpInconclusiveAction: {
				type: 'string',
				enum: ['allow', 'logOnly', 'requireApproval', 'block'],
				optional: false, nullable: false,
			},
			emailValidationAllowImplicitMx: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			emailValidationRequireSpfOrDmarc: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			emailValidationEnableSmtpProbe: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			emailValidationAllowlistDomains: {
				type: 'array',
				items: { type: 'string', optional: false, nullable: false },
				optional: false, nullable: false,
			},
			enableChartsForRemoteUser: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			enableChartsForFederatedInstances: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			enableStatsForFederatedInstances: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			enableServerMachineStats: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			enableIdenticonGeneration: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			manifestJsonOverride: {
				type: 'string',
				optional: false, nullable: false,
			},
			policies: {
				type: 'object',
				optional: false, nullable: false,
			},
			enableFanoutTimeline: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			enableFanoutTimelineDbFallback: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			perLocalUserUserTimelineCacheMax: {
				type: 'number',
				optional: false, nullable: false,
			},
			perRemoteUserUserTimelineCacheMax: {
				type: 'number',
				optional: false, nullable: false,
			},
			perUserHomeTimelineCacheMax: {
				type: 'number',
				optional: false, nullable: false,
			},
			perUserListTimelineCacheMax: {
				type: 'number',
				optional: false, nullable: false,
			},
			enableReactionsBuffering: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			persistNotificationsToDb: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			notificationsPersistToDbOverriddenByConfig: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			notesPerOneAd: {
				type: 'number',
				optional: false, nullable: false,
			},
			backgroundImageUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			deeplAuthKey: {
				type: 'string',
				optional: false, nullable: true,
			},
			deeplIsPro: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			defaultDarkTheme: {
				type: 'string',
				optional: false, nullable: true,
			},
			defaultLightTheme: {
				type: 'string',
				optional: false, nullable: true,
			},
			clientOptions: {
				ref: 'MetaClientOptions',
			},
			recommendedClientPreferences: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'object',
					optional: false, nullable: false,
					properties: {
						key: {
							type: 'string',
							optional: false, nullable: false,
						},
						value: {
							optional: false, nullable: false,
							anyOf: [{
								type: 'string',
							}, {
								type: 'number',
							}, {
								type: 'boolean',
							}, {
								type: 'null',
							}],
						},
					},
				},
			},
			providedClientExtensions: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'object',
					optional: false, nullable: false,
					properties: {
						id: { type: 'string', optional: false, nullable: false },
						type: { type: 'string', optional: false, nullable: false, enum: ['css', 'plugin'] },
						name: { type: 'string', optional: false, nullable: false },
						description: { type: 'string', optional: false, nullable: true },
						author: { type: 'string', optional: false, nullable: true },
						version: { type: 'string', optional: false, nullable: false },
						source: { type: 'string', optional: false, nullable: false },
						featured: { type: 'boolean', optional: false, nullable: false },
						published: { type: 'boolean', optional: false, nullable: false },
						updatedAt: { type: 'string', optional: false, nullable: false },
					},
				},
			},
			providedClientExtensionsRevision: {
				type: 'string',
				optional: false, nullable: false,
			},
			description: {
				type: 'string',
				optional: false, nullable: true,
			},
			disableRegistration: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			impressumUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			maintainerEmail: {
				type: 'string',
				optional: false, nullable: true,
			},
			maintainerName: {
				type: 'string',
				optional: false, nullable: true,
			},
			name: {
				type: 'string',
				optional: false, nullable: true,
			},
			shortName: {
				type: 'string',
				optional: false, nullable: true,
			},
			objectStorageS3ForcePathStyle: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			privacyPolicyUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			inquiryUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			repositoryUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			feedbackUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			summalyProxy: {
				type: 'string',
				optional: false, nullable: true,
				deprecated: true,
				description: '[Deprecated] Use "urlPreviewSummaryProxyUrl" instead.',
			},
			themeColor: {
				type: 'string',
				optional: false, nullable: true,
			},
			tosUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			uri: {
				type: 'string',
				optional: false, nullable: false,
			},
			version: {
				type: 'string',
				optional: false, nullable: false,
			},
			urlPreviewEnabled: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			urlPreviewAllowRedirect: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			urlPreviewTimeout: {
				type: 'number',
				optional: false, nullable: false,
			},
			urlPreviewMaximumContentLength: {
				type: 'number',
				optional: false, nullable: false,
			},
			urlPreviewRequireContentLength: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			urlPreviewUserAgent: {
				type: 'string',
				optional: false, nullable: true,
			},
			urlPreviewSummaryProxyUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			urlPreviewSensitiveList: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'string',
					optional: false, nullable: false,
				},
			},
			federation: {
				type: 'string',
				enum: ['all', 'specified', 'none'],
				optional: false, nullable: false,
			},
			federationHosts: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'string',
					optional: false, nullable: false,
				},
			},
			deliverSuspendedSoftware: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'object',
					optional: false, nullable: false,
					properties: {
						software: {
							type: 'string',
							optional: false, nullable: false,
						},
						versionRange: {
							type: 'string',
							optional: false, nullable: false,
						},
					},
				},
			},
			singleUserMode: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			ugcVisibilityForVisitor: {
				type: 'string',
				enum: ['all', 'local', 'none'],
				optional: false, nullable: false,
			},
			proxyRemoteFiles: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			signToActivityPubGet: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			allowExternalApRedirect: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			enableRemoteNotesCleaning: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			remoteNotesCleaningExpiryDaysForEachNotes: {
				type: 'number',
				optional: false, nullable: false,
			},
			remoteNotesCleaningMaxProcessingDurationInMinutes: {
				type: 'number',
				optional: false, nullable: false,
			},
			showRoleBadgesOfRemoteUsers: {
				type: 'boolean',
				optional: false, nullable: false,
			},

			// tempura: フォーク独自の設定
			approvalRequiredForSignup: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			defaultRequireSigninToViewContents: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			youBlockedImageUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			enableLongIconUrl: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			longIconUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			emailWhitelist: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			openLlmModerationEnabled: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			openLlmModerationApiConfigured: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			openLlmModerationIncludeRemote: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			openLlmModerationVisibilities: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'string',
					optional: false, nullable: false,
				},
			},
			openLlmModerationApiUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			openLlmModerationModel: {
				type: 'string',
				optional: false, nullable: true,
			},
			objectStoragePrefixForRemote: {
				type: 'string',
				optional: false, nullable: true,
			},
			objectStorageCacheDays: {
				type: 'number',
				optional: false, nullable: true,
			},
			enableLoginRiskDetection: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			loginRiskNotifyThreshold: {
				type: 'number',
				optional: false, nullable: false,
			},
			loginRiskStepUpThreshold: {
				type: 'number',
				optional: false, nullable: false,
			},
			loginRiskFlagUnverifiedUsers: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			loginRiskShowDetailsToUser: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			enableSignupIpRestriction: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			signupIpCountryMode: {
				type: 'string',
				enum: ['disabled', 'allowlist', 'denylist'],
				optional: false, nullable: false,
			},
			signupIpCountries: {
				type: 'array',
				optional: false, nullable: false,
				items: { type: 'string' },
			},
			signupIpCountryAction: {
				type: 'string',
				enum: ['allow', 'logOnly', 'requireApproval', 'block'],
				optional: false, nullable: false,
			},
			signupIpUnknownCountryAction: {
				type: 'string',
				enum: ['allow', 'logOnly', 'requireApproval', 'block'],
				optional: false, nullable: false,
			},
			signupIpUntrustedIpAction: {
				type: 'string',
				enum: ['allow', 'logOnly', 'requireApproval', 'block'],
				optional: false, nullable: false,
			},
			signupIpDataFailureMode: {
				type: 'string',
				enum: ['open', 'closed'],
				optional: false, nullable: false,
			},
			signupIpTorAction: {
				type: 'string',
				enum: ['allow', 'logOnly', 'requireApproval', 'block'],
				optional: false, nullable: false,
			},
			signupIpSpamhausDropAction: {
				type: 'string',
				enum: ['allow', 'logOnly', 'requireApproval', 'block'],
				optional: false, nullable: false,
			},
			signupIpVpnAction: {
				type: 'string',
				enum: ['allow', 'logOnly', 'requireApproval', 'block'],
				optional: false, nullable: false,
			},
			signupIpDatacenterAction: {
				type: 'string',
				enum: ['allow', 'logOnly', 'requireApproval', 'block'],
				optional: false, nullable: false,
			},
			signupIpIcloudRelayAction: {
				type: 'string',
				enum: ['allow', 'logOnly', 'requireApproval', 'block'],
				optional: false, nullable: false,
			},
			signupIpInviteBypassMode: {
				type: 'string',
				enum: ['none', 'bypassGeoAndVpn', 'bypassAll'],
				optional: false, nullable: false,
			},
			signupIpInviteBypassTargets: {
				type: 'array',
				optional: false, nullable: false,
				items: { type: 'string', enum: ['ticket', 'fixedInviteCode', 'signupPassphrase'] },
			},
			signupIpAllowlistCidrs: {
				type: 'array',
				optional: false, nullable: false,
				items: { type: 'string' },
			},
			signupIpAllowlistAsns: {
				type: 'array',
				optional: false, nullable: false,
				items: { type: 'number' },
			},
			signupIpLogRetentionDays: {
				type: 'number',
				optional: false, nullable: false,
			},
			backgroundImageUrls: {
				type: 'array',
				optional: false, nullable: true,
			},
			customSplashText: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'string',
				},
			},
			offlinePageConfig: {
				type: 'string',
				optional: false, nullable: true,
			},
			blockMentionsFromUnfamiliarRemoteUsers: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			validateMinimumUsernameLength: {
				type: 'number',
				optional: false, nullable: false,
			},
			useHanaEntrance: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			hanaThemeColor: {
				type: 'string',
				optional: false, nullable: false,
			},
			hanaThemeAltColor: {
				type: 'string',
				optional: false, nullable: false,
			},
			hanaThemeWeakOpacity: {
				type: 'number',
				optional: false, nullable: false,
			},
			hanaModeIcon: {
				type: 'string',
				optional: false, nullable: true,
			},
			hanaModeIconSize: {
				type: 'number',
				optional: false, nullable: false,
			},
			hanaModeIconRadius: {
				type: 'number',
				optional: false, nullable: false,
			},
			hanaModeBackground: {
				type: 'string',
				optional: false, nullable: true,
			},
			defaultFollowedUsers: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'string',
				},
			},
			forciblyFollowedUsers: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'string',
				},
			},
			deeplFreeMode: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			deeplFreeInstance: {
				type: 'string',
				optional: false, nullable: true,
			},
			enableCpuModel: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			customCpuModel: {
				type: 'string',
				optional: false, nullable: true,
			},
			enableCpuCore: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			customCpuCore: {
				type: 'number',
				optional: false, nullable: true,
			},
			enableMemTotal: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			customMemTotal: {
				type: 'number',
				optional: false, nullable: true,
			},
			enableFsTotal: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			customFsTotal: {
				type: 'number',
				optional: false, nullable: true,
			},
			secondsPerSignup: {
				type: 'number',
				optional: false, nullable: false,
			},
			fixedInviteCode: {
				type: 'string',
				optional: false, nullable: true,
			},
			fixedInviteCodeRoleIds: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'string',
					optional: false, nullable: false,
				},
			},
			signupPassphrase: {
				type: 'string',
				optional: false, nullable: true,
			},
			entranceShowTimeLine: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			entranceShowFeatured: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			entranceShowEmojis: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			entranceSelectEmojis: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'string',
				},
			},
			entranceShowStats: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			entranceShowFederation: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			entranceShowDashboard: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			entranceShowSignup: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			entranceShowAnotherInstance: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			entranceShowSignin: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			entranceMarginLeft: {
				type: 'number',
				optional: false, nullable: false,
			},
			entranceMarginRight: {
				type: 'number',
				optional: false, nullable: false,
			},
			entranceMarginTop: {
				type: 'number',
				optional: false, nullable: false,
			},
			entranceMarginBottom: {
				type: 'number',
				optional: false, nullable: false,
			},
			llmUsageRetentionMonths: {
				type: 'integer',
				optional: false, nullable: false,
			},
			llmUsageStartedAt: {
				type: 'string',
				format: 'date-time',
				optional: false, nullable: false,
			},
			serverOpenAIEnabled: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			serverOpenAIApiKey: {
				type: 'string',
				optional: false, nullable: true,
			},
			serverOpenAIBaseURL: {
				type: 'string',
				optional: false, nullable: true,
			},
			serverOpenAIModels: {
				type: 'string',
				optional: false, nullable: false,
			},
			serverOpenAITemperature: {
				type: 'number',
				optional: false, nullable: true,
			},
			serverOpenAIMaxTokens: {
				type: 'number',
				optional: false, nullable: true,
			},
			serverOpenAITopP: {
				type: 'number',
				optional: false, nullable: true,
			},
			serverOpenAIReasoningEffort: {
				type: 'string',
				optional: false, nullable: true,
			},
			serverOpenAIExtraParams: {
				type: 'string',
				optional: false, nullable: true,
			},
			customCursorUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			customCursorPointerUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			customCursorTextUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			customCursorProgressUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			customCursorWaitUrl: {
				type: 'string',
				optional: false, nullable: true,
			},
			enableContactForm: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			contactFormLimit: {
				type: 'number',
				optional: false, nullable: false,
			},
			contactFormRequireAuth: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			contactFormCategories: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'object',
					optional: false, nullable: false,
					properties: {
						key: {
							type: 'string',
							optional: false, nullable: false,
						},
						text: {
							type: 'string',
							optional: false, nullable: false,
						},
						enabled: {
							type: 'boolean',
							optional: false, nullable: false,
						},
						order: {
							type: 'number',
							optional: false, nullable: false,
						},
						isDefault: {
							type: 'boolean',
							optional: false, nullable: false,
						},
					},
				},
			},
			requireSignedApFetch: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			allowUnregisteredApSignerVerification: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			proxyAccountFollowMode: {
				type: 'string',
				optional: false, nullable: false,
				enum: ['always', 'skipIfFollowed', 'disabled'],
			},
			...anonymousAccessFlagResponseSchemas,
			anonymousAccessSettings: anonymousAccessSettingMetadataSchema,
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.config)
		private config: Config,

		private metaService: MetaService,
		private systemAccountService: SystemAccountService,
	) {
		super(meta, paramDef, async () => {
			const instance = await this.metaService.fetch(true);

			// tempura: フォーク独自の設定 (LLM モデレーションの可視性値の正規化)
			const normalizedOpenLlmModerationVisibilities = Array.isArray(
				instance.openLlmModerationVisibilities,
			)
				? instance.openLlmModerationVisibilities.filter(
					(visibility): visibility is (typeof DEFAULT_OPEN_LLM_MODERATION_VISIBILITIES)[number] =>
						DEFAULT_OPEN_LLM_MODERATION_VISIBILITIES.includes(
							visibility as (typeof DEFAULT_OPEN_LLM_MODERATION_VISIBILITIES)[number],
						),
				)
				: null;
			const openLlmModerationVisibilities =
				normalizedOpenLlmModerationVisibilities ?? [
					...DEFAULT_OPEN_LLM_MODERATION_VISIBILITIES,
				];

			const proxy = await this.systemAccountService.fetch('proxy');
			const providedClientExtensions = instance.providedClientExtensions ?? [];

			return {
				maintainerName: instance.maintainerName,
				maintainerEmail: instance.maintainerEmail,
				version: this.config.version,
				name: instance.name,
				shortName: instance.shortName,
				uri: this.config.url,
				description: instance.description,
				langs: instance.langs,
				tosUrl: instance.termsOfServiceUrl,
				repositoryUrl: instance.repositoryUrl,
				feedbackUrl: instance.feedbackUrl,
				impressumUrl: instance.impressumUrl,
				privacyPolicyUrl: instance.privacyPolicyUrl,
				inquiryUrl: instance.inquiryUrl,
				disableRegistration: instance.disableRegistration,
				emailRequiredForSignup: instance.emailRequiredForSignup,
				enableHcaptcha: instance.enableHcaptcha,
				hcaptchaSiteKey: instance.hcaptchaSiteKey,
				enableMcaptcha: instance.enableMcaptcha,
				mcaptchaSiteKey: instance.mcaptchaSitekey,
				mcaptchaInstanceUrl: instance.mcaptchaInstanceUrl,
				enableRecaptcha: instance.enableRecaptcha,
				recaptchaSiteKey: instance.recaptchaSiteKey,
				enableTurnstile: instance.enableTurnstile,
				turnstileSiteKey: instance.turnstileSiteKey,
				enableCap: instance.enableCap,
				capSiteKey: instance.capSiteKey,
				capInstanceUrl: instance.capInstanceUrl,
				enableTestcaptcha: instance.enableTestcaptcha,
				googleAnalyticsMeasurementId: instance.googleAnalyticsMeasurementId,
				swPublickey: instance.swPublicKey,
				themeColor: instance.themeColor,
				mascotImageUrl: instance.mascotImageUrl,
				bannerUrl: instance.bannerUrl,
				serverErrorImageUrl: instance.serverErrorImageUrl,
				notFoundImageUrl: instance.notFoundImageUrl,
				infoImageUrl: instance.infoImageUrl,
				iconUrl: instance.iconUrl,
				app192IconUrl: instance.app192IconUrl,
				app512IconUrl: instance.app512IconUrl,
				backgroundImageUrl: instance.backgroundImageUrl,
				logoImageUrl: instance.logoImageUrl,
				defaultLightTheme: instance.defaultLightTheme,
				defaultDarkTheme: instance.defaultDarkTheme,
				clientOptions: instance.clientOptions,
				recommendedClientPreferences: instance.recommendedClientPreferences,
				providedClientExtensions,
				providedClientExtensionsRevision: providedClientExtensionsRevision(providedClientExtensions),
				enableEmail: instance.enableEmail,
				enableServiceWorker: instance.enableServiceWorker,
				translatorAvailable: instance.deeplAuthKey != null,
				cacheRemoteFiles: instance.cacheRemoteFiles,
				cacheRemoteSensitiveFiles: instance.cacheRemoteSensitiveFiles,
				pinnedUsers: instance.pinnedUsers,
				hiddenTags: instance.hiddenTags,
				blockedHosts: instance.blockedHosts,
				silencedHosts: instance.silencedHosts,
				mediaSilencedHosts: instance.mediaSilencedHosts,
				sensitiveWords: instance.sensitiveWords,
				prohibitedWords: instance.prohibitedWords,
				prohibitedWordsForNameOfUser: instance.prohibitedWordsForNameOfUser,
				preservedUsernames: instance.preservedUsernames,
				hcaptchaSecretKey: instance.hcaptchaSecretKey,
				mcaptchaSecretKey: instance.mcaptchaSecretKey,
				recaptchaSecretKey: instance.recaptchaSecretKey,
				turnstileSecretKey: instance.turnstileSecretKey,
				capSecretKey: instance.capSecretKey,
				sensitiveMediaDetection: instance.sensitiveMediaDetection,
				sensitiveMediaDetectionSensitivity: instance.sensitiveMediaDetectionSensitivity,
				setSensitiveFlagAutomatically: instance.setSensitiveFlagAutomatically,
				enableSensitiveMediaDetectionForVideos: instance.enableSensitiveMediaDetectionForVideos,
				sensitiveMediaDetectionApiUrl: instance.sensitiveMediaDetectionApiUrl,
				sensitiveMediaDetectionApiKey: instance.sensitiveMediaDetectionApiKey,
				sensitiveMediaDetectionTimeout: instance.sensitiveMediaDetectionTimeout,
				sensitiveMediaDetectionMaxImagesPerRequest: instance.sensitiveMediaDetectionMaxImagesPerRequest,
				proxyAccountId: proxy.id,
				email: instance.email,
				smtpSecure: instance.smtpSecure,
				smtpHost: instance.smtpHost,
				smtpPort: instance.smtpPort,
				smtpUser: instance.smtpUser,
				smtpPass: instance.smtpPass,
				swPrivateKey: instance.swPrivateKey,
				useObjectStorage: instance.useObjectStorage,
				objectStorageBaseUrl: instance.objectStorageBaseUrl,
				objectStorageBucket: instance.objectStorageBucket,
				objectStoragePrefix: instance.objectStoragePrefix,
				objectStorageEndpoint: instance.objectStorageEndpoint,
				objectStorageRegion: instance.objectStorageRegion,
				objectStoragePort: instance.objectStoragePort,
				objectStorageAccessKey: instance.objectStorageAccessKey,
				objectStorageSecretKey: instance.objectStorageSecretKey,
				objectStorageUseSSL: instance.objectStorageUseSSL,
				objectStorageUseProxy: instance.objectStorageUseProxy,
				objectStorageSetPublicRead: instance.objectStorageSetPublicRead,
				objectStorageS3ForcePathStyle: instance.objectStorageS3ForcePathStyle,
				deeplAuthKey: instance.deeplAuthKey,
				deeplIsPro: instance.deeplIsPro,
				enableIpLogging: instance.enableIpLogging,
				enableActiveEmailValidation: instance.enableActiveEmailValidation,
				enableVerifymailApi: instance.enableVerifymailApi,
				verifymailAuthKey: instance.verifymailAuthKey,
				enableTruemailApi: instance.enableTruemailApi,
				truemailInstance: instance.truemailInstance,
				truemailAuthKey: instance.truemailAuthKey,
				emailValidationPrivacyRelayAction: instance.emailValidationPrivacyRelayAction,
				emailValidationRoleAccountAction: instance.emailValidationRoleAccountAction,
				emailValidationDnsFailureAction: instance.emailValidationDnsFailureAction,
				emailValidationSmtpCatchAllAction: instance.emailValidationSmtpCatchAllAction,
				emailValidationSmtpInconclusiveAction: instance.emailValidationSmtpInconclusiveAction,
				emailValidationAllowImplicitMx: instance.emailValidationAllowImplicitMx,
				emailValidationRequireSpfOrDmarc: instance.emailValidationRequireSpfOrDmarc,
				emailValidationEnableSmtpProbe: instance.emailValidationEnableSmtpProbe,
				emailValidationAllowlistDomains: instance.emailValidationAllowlistDomains,
				enableChartsForRemoteUser: instance.enableChartsForRemoteUser,
				enableChartsForFederatedInstances: instance.enableChartsForFederatedInstances,
				enableStatsForFederatedInstances: instance.enableStatsForFederatedInstances,
				enableServerMachineStats: instance.enableServerMachineStats,
				enableIdenticonGeneration: instance.enableIdenticonGeneration,
				bannedEmailDomains: instance.bannedEmailDomains,
				rootUserId: instance.rootUserId,
				policies: { ...DEFAULT_POLICIES, ...instance.policies },
				manifestJsonOverride: instance.manifestJsonOverride,
				enableFanoutTimeline: instance.enableFanoutTimeline,
				enableFanoutTimelineDbFallback: instance.enableFanoutTimelineDbFallback,
				perLocalUserUserTimelineCacheMax: instance.perLocalUserUserTimelineCacheMax,
				perRemoteUserUserTimelineCacheMax: instance.perRemoteUserUserTimelineCacheMax,
				perUserHomeTimelineCacheMax: instance.perUserHomeTimelineCacheMax,
				perUserListTimelineCacheMax: instance.perUserListTimelineCacheMax,
				enableReactionsBuffering: instance.enableReactionsBuffering,
				persistNotificationsToDb: this.config.notificationsPersistToDb ?? instance.persistNotificationsToDb,
				notificationsPersistToDbOverriddenByConfig: this.config.notificationsPersistToDb != null,
				notesPerOneAd: instance.notesPerOneAd,
				summalyProxy: instance.urlPreviewSummaryProxyUrl,
				urlPreviewEnabled: instance.urlPreviewEnabled,
				urlPreviewAllowRedirect: instance.urlPreviewAllowRedirect,
				urlPreviewTimeout: instance.urlPreviewTimeout,
				urlPreviewMaximumContentLength: instance.urlPreviewMaximumContentLength,
				urlPreviewRequireContentLength: instance.urlPreviewRequireContentLength,
				urlPreviewUserAgent: instance.urlPreviewUserAgent,
				urlPreviewSummaryProxyUrl: instance.urlPreviewSummaryProxyUrl,
				urlPreviewSensitiveList: instance.urlPreviewSensitiveList,
				federation: instance.federation,
				federationHosts: instance.federationHosts,
				deliverSuspendedSoftware: instance.deliverSuspendedSoftware,
				singleUserMode: instance.singleUserMode,
				ugcVisibilityForVisitor: instance.ugcVisibilityForVisitor,
				proxyRemoteFiles: instance.proxyRemoteFiles,
				signToActivityPubGet: instance.signToActivityPubGet,
				allowExternalApRedirect: instance.allowExternalApRedirect,
				enableRemoteNotesCleaning: instance.enableRemoteNotesCleaning,
				remoteNotesCleaningExpiryDaysForEachNotes: instance.remoteNotesCleaningExpiryDaysForEachNotes,
				remoteNotesCleaningMaxProcessingDurationInMinutes: instance.remoteNotesCleaningMaxProcessingDurationInMinutes,
				showRoleBadgesOfRemoteUsers: instance.showRoleBadgesOfRemoteUsers,

				// tempura: フォーク独自の設定
				approvalRequiredForSignup: instance.approvalRequiredForSignup,
				defaultRequireSigninToViewContents: instance.defaultRequireSigninToViewContents,
				youBlockedImageUrl: instance.youBlockedImageUrl,
				enableLongIconUrl: instance.enableLongIconUrl,
				longIconUrl: instance.longIconUrl,
				backgroundImageUrls: instance.backgroundImageUrls,
				openLlmModerationEnabled: instance.openLlmModerationEnabled ?? false,
				openLlmModerationApiConfigured:
					instance.openLlmModerationApiKey != null,
				openLlmModerationIncludeRemote:
					instance.openLlmModerationIncludeRemote ?? false,
				openLlmModerationApiUrl: instance.openLlmModerationApiUrl,
				openLlmModerationModel: instance.openLlmModerationModel,
				objectStoragePrefixForRemote: instance.objectStoragePrefixForRemote,
				objectStorageCacheDays: instance.objectStorageCacheDays,
				enableLoginRiskDetection: instance.enableLoginRiskDetection,
				loginRiskNotifyThreshold: instance.loginRiskNotifyThreshold,
				loginRiskStepUpThreshold: instance.loginRiskStepUpThreshold,
				loginRiskFlagUnverifiedUsers: instance.loginRiskFlagUnverifiedUsers,
				loginRiskShowDetailsToUser: instance.loginRiskShowDetailsToUser,
				enableSignupIpRestriction: instance.enableSignupIpRestriction,
				signupIpCountryMode: instance.signupIpCountryMode,
				signupIpCountries: instance.signupIpCountries,
				signupIpCountryAction: instance.signupIpCountryAction,
				signupIpUnknownCountryAction: instance.signupIpUnknownCountryAction,
				signupIpUntrustedIpAction: instance.signupIpUntrustedIpAction,
				signupIpDataFailureMode: instance.signupIpDataFailureMode,
				signupIpTorAction: instance.signupIpTorAction,
				signupIpSpamhausDropAction: instance.signupIpSpamhausDropAction,
				signupIpVpnAction: instance.signupIpVpnAction,
				signupIpDatacenterAction: instance.signupIpDatacenterAction,
				signupIpIcloudRelayAction: instance.signupIpIcloudRelayAction,
				signupIpInviteBypassMode: instance.signupIpInviteBypassMode,
				signupIpInviteBypassTargets: instance.signupIpInviteBypassTargets,
				signupIpAllowlistCidrs: instance.signupIpAllowlistCidrs,
				signupIpAllowlistAsns: instance.signupIpAllowlistAsns,
				signupIpLogRetentionDays: instance.signupIpLogRetentionDays,
				emailWhitelist: instance.emailWhitelist,
				requireSignedApFetch: instance.requireSignedApFetch,
				allowUnregisteredApSignerVerification:
					instance.allowUnregisteredApSignerVerification,
				proxyAccountFollowMode: instance.proxyAccountFollowMode,
				...extractAnonymousAccessFlagValues(instance),
				anonymousAccessSettings: getAnonymousAccessSettingMetadata(),
				customSplashText: instance.customSplashText,
				offlinePageConfig: instance.offlinePageConfig,
				blockMentionsFromUnfamiliarRemoteUsers:
					instance.blockMentionsFromUnfamiliarRemoteUsers,
				validateMinimumUsernameLength: instance.validateMinimumUsernameLength,
				useHanaEntrance: instance.useHanaEntrance,
				hanaThemeColor: instance.hanaThemeColor,
				hanaThemeAltColor: instance.hanaThemeAltColor,
				hanaThemeWeakOpacity: instance.hanaThemeWeakOpacity,
				hanaModeIcon: instance.hanaModeIcon,
				hanaModeIconSize: instance.hanaModeIconSize,
				hanaModeIconRadius: instance.hanaModeIconRadius,
				hanaModeBackground: instance.hanaModeBackground,
				defaultFollowedUsers: instance.defaultFollowedUsers,
				forciblyFollowedUsers: instance.forciblyFollowedUsers,
				deeplFreeMode: instance.deeplFreeMode,
				deeplFreeInstance: instance.deeplFreeInstance,
				enableCpuModel: instance.enableCpuModel,
				customCpuModel: instance.customCpuModel,
				enableCpuCore: instance.enableCpuCore,
				customCpuCore: instance.customCpuCore,
				enableMemTotal: instance.enableMemTotal,
				customMemTotal: instance.customMemTotal,
				enableFsTotal: instance.enableFsTotal,
				customFsTotal: instance.customFsTotal,
				secondsPerSignup: instance.secondsPerSignup,
				fixedInviteCode: instance.fixedInviteCode,
				fixedInviteCodeRoleIds: instance.fixedInviteCodeRoleIds,
				signupPassphrase: instance.signupPassphrase,
				entranceShowTimeLine: instance.entranceShowTimeLine,
				entranceShowFeatured: instance.entranceShowFeatured,
				entranceShowEmojis: instance.entranceShowEmojis,
				entranceSelectEmojis: instance.entranceSelectEmojis,
				entranceShowStats: instance.entranceShowStats,
				entranceShowFederation: instance.entranceShowFederation,
				entranceShowDashboard: instance.entranceShowDashboard,
				entranceShowSignup: instance.entranceShowSignup,
				entranceShowAnotherInstance: instance.entranceShowAnotherInstance,
				entranceShowSignin: instance.entranceShowSignin,
				entranceMarginLeft: instance.entranceMarginLeft,
				entranceMarginRight: instance.entranceMarginRight,
				entranceMarginTop: instance.entranceMarginTop,
				entranceMarginBottom: instance.entranceMarginBottom,
				llmUsageRetentionMonths: instance.llmUsageRetentionMonths,
				llmUsageStartedAt: instance.llmUsageStartedAt.toISOString(),
				serverOpenAIEnabled: instance.serverOpenAIEnabled,
				serverOpenAIApiKey: instance.serverOpenAIApiKey,
				serverOpenAIBaseURL: instance.serverOpenAIBaseURL,
				serverOpenAIModels: instance.serverOpenAIModels,
				serverOpenAITemperature: instance.serverOpenAITemperature,
				serverOpenAIMaxTokens: instance.serverOpenAIMaxTokens,
				serverOpenAITopP: instance.serverOpenAITopP,
				serverOpenAIReasoningEffort: instance.serverOpenAIReasoningEffort,
				serverOpenAIExtraParams: instance.serverOpenAIExtraParams,
				customCursorUrl: instance.customCursorUrl,
				customCursorPointerUrl: instance.customCursorPointerUrl,
				customCursorTextUrl: instance.customCursorTextUrl,
				customCursorProgressUrl: instance.customCursorProgressUrl,
				customCursorWaitUrl: instance.customCursorWaitUrl,
				enableContactForm: instance.enableContactForm,
				contactFormLimit: instance.contactFormLimit,
				contactFormRequireAuth: instance.contactFormRequireAuth,
				contactFormCategories: instance.contactFormCategories,
				openLlmModerationVisibilities,
			};
		});
	}
}
