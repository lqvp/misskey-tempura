/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Entity, Column, PrimaryColumn, ManyToOne, Check } from 'typeorm';
import type { SignupIpAction, SignupIpCountryMode, SignupIpDataFailureMode, SignupIpInviteBypassMode, SignupIpInviteBypassTarget } from '@/misc/signup-ip-policy.js';
import type { EmailValidationAction } from '@/misc/email-validation-policy.js';
import { anonymousAccessSettingsRegistry, type AnonymousAccessFlagKey } from '@/misc/anonymous-access-settings.js';
import { id } from './util/id.js';
import { MiUser } from './User.js';

const anonymousAccessFlagColumn = (): PropertyDecorator => Column('boolean', {
	default: anonymousAccessSettingsRegistry.defaultValue,
});

export type RecommendedClientPreference = {
	key: string;
	value: string | number | boolean | null;
};

export type ProvidedClientExtension = {
	id: string;
	type: 'css' | 'plugin';
	name: string;
	description: string | null;
	author: string | null;
	version: string;
	source: string;
	featured: boolean;
	published: boolean;
	updatedAt: string;
};

@Entity('meta')
@Check(
	'chk_signup_ip_country_allowlist_not_empty',
	`((NOT "enableSignupIpRestriction") OR (("signupIpCountryMode")::text <> 'allowlist'::text) OR (cardinality("signupIpCountries") > 0))`,
)
export class MiMeta implements Record<AnonymousAccessFlagKey, boolean> {
	@PrimaryColumn({
		type: 'varchar',
		length: 32,
	})
	public id: string;

	@Column({
		...id(),
		nullable: true,
	})
	public rootUserId: MiUser['id'] | null;

	@ManyToOne(() => MiUser, {
		onDelete: 'SET NULL',
		nullable: true,
	})
	public rootUser: MiUser | null;

	@Column('varchar', {
		length: 1024, nullable: true,
	})
	public name: string | null;

	@Column('varchar', {
		length: 64, nullable: true,
	})
	public shortName: string | null;

	@Column('varchar', {
		length: 1024, nullable: true,
	})
	public description: string | null;

	/**
	 * メンテナの名前
	 */
	@Column('varchar', {
		length: 1024, nullable: true,
	})
	public maintainerName: string | null;

	/**
	 * メンテナの連絡先
	 */
	@Column('varchar', {
		length: 1024, nullable: true,
	})
	public maintainerEmail: string | null;

	@Column('boolean', {
		default: true,
	})
	public disableRegistration: boolean;

	@Column('varchar', {
		length: 1024, array: true, default: '{}',
	})
	public langs: string[];

	@Column('varchar', {
		length: 1024, array: true, default: '{}',
	})
	public pinnedUsers: string[];

	@Column('varchar', {
		length: 1024, array: true, default: '{}',
	})
	public hiddenTags: string[];

	@Column('varchar', {
		length: 1024, array: true, default: '{}',
	})
	public blockedHosts: string[];

	@Column('varchar', {
		length: 1024, array: true, default: '{}',
	})
	public sensitiveWords: string[];

	@Column('varchar', {
		length: 1024, array: true, default: '{}',
	})
	public prohibitedWords: string[];

	@Column('varchar', {
		length: 1024, array: true, default: '{}',
	})
	public prohibitedWordsForNameOfUser: string[];

	@Column('varchar', {
		length: 1024, array: true, default: '{}',
	})
	public silencedHosts: string[];

	@Column('varchar', {
		length: 1024, array: true, default: '{}',
	})
	public mediaSilencedHosts: string[];

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public themeColor: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public mascotImageUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public bannerUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public backgroundImageUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public logoImageUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public iconUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public app192IconUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public app512IconUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public serverErrorImageUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public notFoundImageUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public infoImageUrl: string | null;

	@Column('boolean', {
		default: false,
	})
	public cacheRemoteFiles: boolean;

	@Column('boolean', {
		default: true,
	})
	public cacheRemoteSensitiveFiles: boolean;

	@Column('boolean', {
		default: false,
	})
	public emailRequiredForSignup: boolean;

	@Column('boolean', {
		default: false,
	})
	public enableHcaptcha: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public hcaptchaSiteKey: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public hcaptchaSecretKey: string | null;

	@Column('boolean', {
		default: false,
	})
	public enableMcaptcha: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public mcaptchaSitekey: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public mcaptchaSecretKey: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public mcaptchaInstanceUrl: string | null;

	@Column('boolean', {
		default: false,
	})
	public enableRecaptcha: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public recaptchaSiteKey: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public recaptchaSecretKey: string | null;

	@Column('boolean', {
		default: false,
	})
	public enableTurnstile: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public turnstileSiteKey: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public turnstileSecretKey: string | null;

	@Column('boolean', {
		default: false,
	})
	public enableCap: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public capSiteKey: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public capSecretKey: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public capInstanceUrl: string | null;

	@Column('boolean', {
		default: false,
	})
	public enableTestcaptcha: boolean;

	// chaptcha系を追加した際にはnodeinfoのレスポンスに追加するのを忘れないようにすること

	@Column('enum', {
		enum: ['none', 'all', 'local', 'remote'],
		default: 'none',
	})
	public sensitiveMediaDetection: 'none' | 'all' | 'local' | 'remote';

	@Column('enum', {
		enum: ['medium', 'low', 'high', 'veryLow', 'veryHigh'],
		default: 'medium',
	})
	public sensitiveMediaDetectionSensitivity: 'medium' | 'low' | 'high' | 'veryLow' | 'veryHigh';

	@Column('boolean', {
		default: false,
	})
	public setSensitiveFlagAutomatically: boolean;

	@Column('boolean', {
		default: false,
	})
	public enableSensitiveMediaDetectionForVideos: boolean;

	@Column('varchar', {
		length: 1024, nullable: true,
	})
	public sensitiveMediaDetectionApiUrl: string | null;

	@Column('varchar', {
		length: 1024, nullable: true,
	})
	public sensitiveMediaDetectionApiKey: string | null;

	@Column('integer', {
		default: 60000,
	})
	public sensitiveMediaDetectionTimeout: number;

	@Column('integer', {
		default: 4,
	})
	public sensitiveMediaDetectionMaxImagesPerRequest: number;

	@Column('boolean', {
		default: false,
	})
	public enableEmail: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public email: string | null;

	@Column('boolean', {
		default: false,
	})
	public smtpSecure: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public smtpHost: string | null;

	@Column('integer', {
		nullable: true,
	})
	public smtpPort: number | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public smtpUser: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public smtpPass: string | null;

	@Column('boolean', {
		default: false,
	})
	public enableServiceWorker: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public swPublicKey: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public swPrivateKey: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public deeplAuthKey: string | null;

	@Column('boolean', {
		default: false,
	})
	public deeplIsPro: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public termsOfServiceUrl: string | null;

	@Column('varchar', {
		length: 1024,
		default: 'https://github.com/lqvp/misskey-tempura',
		nullable: true,
	})
	public repositoryUrl: string | null;

	@Column('varchar', {
		length: 1024,
		default: 'https://github.com/lqvp/misskey-tempura/issues/new',
		nullable: true,
	})
	public feedbackUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public impressumUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public privacyPolicyUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public inquiryUrl: string | null;

	@Column('varchar', {
		length: 8192,
		nullable: true,
	})
	public defaultLightTheme: string | null;

	@Column('varchar', {
		length: 8192,
		nullable: true,
	})
	public defaultDarkTheme: string | null;

	@Column('boolean', {
		default: false,
	})
	public useObjectStorage: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public objectStorageBucket: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public objectStoragePrefix: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public objectStorageBaseUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public objectStorageEndpoint: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public objectStorageRegion: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public objectStorageAccessKey: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public objectStorageSecretKey: string | null;

	@Column('integer', {
		nullable: true,
	})
	public objectStoragePort: number | null;

	@Column('boolean', {
		default: true,
	})
	public objectStorageUseSSL: boolean;

	@Column('boolean', {
		default: true,
	})
	public objectStorageUseProxy: boolean;

	@Column('boolean', {
		default: false,
	})
	public objectStorageSetPublicRead: boolean;

	@Column('boolean', {
		default: true,
	})
	public objectStorageS3ForcePathStyle: boolean;

	@Column('boolean', {
		default: false,
	})
	public enableIpLogging: boolean;

	@Column('boolean', {
		default: true,
	})
	public enableActiveEmailValidation: boolean;

	@Column('boolean', {
		default: false,
	})
	public enableVerifymailApi: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public verifymailAuthKey: string | null;

	@Column('boolean', {
		default: false,
	})
	public enableTruemailApi: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public truemailInstance: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public truemailAuthKey: string | null;

	@Column('varchar', {
		length: 16,
		default: 'allow',
	})
	public emailValidationPrivacyRelayAction: EmailValidationAction;

	@Column('varchar', {
		length: 16,
		default: 'logOnly',
	})
	public emailValidationRoleAccountAction: EmailValidationAction;

	@Column('varchar', {
		length: 16,
		default: 'requireApproval',
	})
	public emailValidationDnsFailureAction: EmailValidationAction;

	@Column('varchar', {
		length: 16,
		default: 'requireApproval',
	})
	public emailValidationSmtpCatchAllAction: EmailValidationAction;

	@Column('varchar', {
		length: 16,
		default: 'allow',
	})
	public emailValidationSmtpInconclusiveAction: EmailValidationAction;

	@Column('boolean', {
		default: false,
	})
	public emailValidationAllowImplicitMx: boolean;

	@Column('boolean', {
		default: false,
	})
	public emailValidationRequireSpfOrDmarc: boolean;

	@Column('boolean', {
		default: false,
	})
	public emailValidationEnableSmtpProbe: boolean;

	@Column('varchar', {
		length: 253,
		array: true,
		default: '{}',
	})
	public emailValidationAllowlistDomains: string[];

	@Column('boolean', {
		default: true,
	})
	public enableChartsForRemoteUser: boolean;

	@Column('boolean', {
		default: true,
	})
	public enableChartsForFederatedInstances: boolean;

	@Column('boolean', {
		default: true,
	})
	public enableStatsForFederatedInstances: boolean;

	@Column('boolean', {
		default: false,
	})
	public enableServerMachineStats: boolean;

	@Column('boolean', {
		default: false,
		comment: 'Whether to persist notifications to the database in addition to Redis streams.',
	})
	public persistNotificationsToDb: boolean;

	@Column('boolean', {
		default: true,
	})
	public enableIdenticonGeneration: boolean;

	@Column('jsonb', {
		default: { },
	})
	public policies: Record<string, any>;

	@Column('varchar', {
		length: 280,
		array: true,
		default: '{}',
	})
	public serverRules: string[];

	@Column('varchar', {
		length: 8192,
		default: '{}',
	})
	public manifestJsonOverride: string;

	@Column('varchar', {
		length: 1024,
		array: true,
		default: '{}',
	})
	public bannedEmailDomains: string[];

	@Column('varchar', {
		length: 1024, array: true, default: ['admin', 'administrator', 'root', 'system', 'maintainer', 'host', 'mod', 'moderator', 'owner', 'superuser', 'staff', 'auth', 'i', 'me', 'everyone', 'all', 'mention', 'mentions', 'example', 'user', 'users', 'account', 'accounts', 'official', 'help', 'helps', 'support', 'supports', 'info', 'information', 'informations', 'announce', 'announces', 'announcement', 'announcements', 'notice', 'notification', 'notifications', 'dev', 'developer', 'developers', 'tech', 'misskey'],
	})
	public preservedUsernames: string[];

	@Column('boolean', {
		default: true,
	})
	public enableFanoutTimeline: boolean;

	@Column('boolean', {
		default: true,
	})
	public enableFanoutTimelineDbFallback: boolean;

	@Column('integer', {
		default: 300,
	})
	public perLocalUserUserTimelineCacheMax: number;

	@Column('integer', {
		default: 100,
	})
	public perRemoteUserUserTimelineCacheMax: number;

	@Column('integer', {
		default: 300,
	})
	public perUserHomeTimelineCacheMax: number;

	@Column('integer', {
		default: 300,
	})
	public perUserListTimelineCacheMax: number;

	@Column('boolean', {
		default: false,
	})
	public enableReactionsBuffering: boolean;

	@Column('integer', {
		default: 0,
	})
	public notesPerOneAd: number;

	@Column('boolean', {
		default: true,
	})
	public urlPreviewEnabled: boolean;

	@Column('boolean', {
		default: true,
	})
	public urlPreviewAllowRedirect: boolean;

	@Column('integer', {
		default: 10000,
	})
	public urlPreviewTimeout: number;

	@Column('bigint', {
		default: 1024 * 1024 * 10,
	})
	public urlPreviewMaximumContentLength: number;

	@Column('boolean', {
		default: false,
	})
	public urlPreviewRequireContentLength: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public urlPreviewSummaryProxyUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
		default: null,
	})
	public urlPreviewUserAgent: string | null;

	@Column('varchar', {
		length: 3072, array: true, default: '{}',
	})
	public urlPreviewSensitiveList: string[];

	@Column('varchar', {
		length: 128,
		default: 'none',
	})
	public federation: 'all' | 'specified' | 'none';

	@Column('varchar', {
		length: 1024,
		array: true,
		default: '{}',
	})
	public federationHosts: string[];

	@Column('varchar', {
		length: 128,
		default: 'local',
	})
	public ugcVisibilityForVisitor: 'all' | 'local' | 'none';

	@Column('varchar', {
		length: 64,
		nullable: true,
	})
	public googleAnalyticsMeasurementId: string | null;

	@Column('jsonb', {
		default: [],
	})
	public deliverSuspendedSoftware: SoftwareSuspension[];

	@Column('boolean', {
		default: false,
	})
	public singleUserMode: boolean;

	@Column('boolean', {
		default: true,
	})
	public proxyRemoteFiles: boolean;

	@Column('boolean', {
		default: true,
	})
	public signToActivityPubGet: boolean;

	@Column('boolean', {
		default: true,
	})
	public allowExternalApRedirect: boolean;

	@Column('boolean', {
		default: false,
	})
	public enableRemoteNotesCleaning: boolean;

	@Column('integer', {
		default: 60, // minutes
	})
	public remoteNotesCleaningMaxProcessingDurationInMinutes: number;

	@Column('integer', {
		default: 90, // days
	})
	public remoteNotesCleaningExpiryDaysForEachNotes: number;

	@Column('boolean', {
		default: false,
	})
	public showRoleBadgesOfRemoteUsers: boolean;

	@Column('jsonb', {
		default: { },
	})
	public clientOptions: {
		entrancePageStyle: 'classic' | 'simple';
		showTimelineForVisitor: boolean;
		showActivitiesForVisitor: boolean;
	};

	@Column('jsonb', {
		default: [],
	})
	public recommendedClientPreferences: RecommendedClientPreference[];

	@Column('jsonb', {
		default: [],
	})
	public providedClientExtensions: ProvidedClientExtension[];

	// Contact Form Settings

	// tempura: フォーク独自の設定
	@Column('jsonb', {
		default: [],
		nullable: true,
	})
	public backgroundImageUrls: { url: string }[];

	@Column('boolean', {
		default: false,
	})
	public enableLongIconUrl: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public longIconUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public youBlockedImageUrl: string | null;

	@Column('boolean', {
		default: false,
	})
	public approvalRequiredForSignup: boolean;

	@Column('boolean', {
		default: false,
	})
	public defaultRequireSigninToViewContents: boolean;

	@Column('boolean', {
		default: false,
	})
	public openLlmModerationEnabled: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public openLlmModerationApiKey: string | null;

	@Column('boolean', {
		default: false,
	})
	public openLlmModerationIncludeRemote: boolean;

	@Column('varchar', {
		length: 64,
		array: true,
		default: ['public', 'public_non_ltl', 'home', 'followers', 'specified'],
	})
	public openLlmModerationVisibilities: string[];

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public openLlmModerationApiUrl: string | null;

	@Column('varchar', {
		length: 256,
		nullable: true,
	})
	public openLlmModerationModel: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public objectStoragePrefixForRemote: string | null;

	@Column('integer', {
		nullable: true,
	})
	public objectStorageCacheDays: number | null;

	@Column('boolean', {
		default: false,
	})
	public enableLoginRiskDetection: boolean;

	@Column('integer', {
		default: 30,
	})
	public loginRiskNotifyThreshold: number;

	@Column('integer', {
		default: 60,
	})
	public loginRiskStepUpThreshold: number;

	@Column('boolean', {
		default: false,
	})
	public loginRiskFlagUnverifiedUsers: boolean;

	/**
	 * 不審なログインの記録(点数・判定理由)を本人にも見せるか。false なら管理側だけ
	 */
	@Column('boolean', {
		default: false,
	})
	public loginRiskShowDetailsToUser: boolean;

	/**
	 * 不審ログイン検知で、端末トークンと IP プレフィックスをハッシュにするときの鍵。
	 * 最初に使うときに乱数で作る。API では返さない
	 */
	@Column('varchar', {
		length: 128,
		nullable: true,
	})
	public loginRiskSecret: string | null;

	@Column('boolean', {
		default: false,
	})
	public enableSignupIpRestriction: boolean;

	@Column('varchar', {
		length: 16,
		default: 'disabled',
	})
	public signupIpCountryMode: SignupIpCountryMode;

	@Column('varchar', {
		length: 2,
		array: true,
		default: '{}',
	})
	public signupIpCountries: string[];

	@Column('varchar', {
		length: 16,
		default: 'block',
	})
	public signupIpCountryAction: SignupIpAction;

	@Column('varchar', {
		length: 16,
		default: 'requireApproval',
	})
	public signupIpUnknownCountryAction: SignupIpAction;

	@Column('varchar', {
		length: 16,
		default: 'logOnly',
	})
	public signupIpUntrustedIpAction: SignupIpAction;

	@Column('varchar', {
		length: 16,
		default: 'open',
	})
	public signupIpDataFailureMode: SignupIpDataFailureMode;

	@Column('varchar', {
		length: 16,
		default: 'block',
	})
	public signupIpTorAction: SignupIpAction;

	@Column('varchar', {
		length: 16,
		default: 'block',
	})
	public signupIpSpamhausDropAction: SignupIpAction;

	@Column('varchar', {
		length: 16,
		default: 'requireApproval',
	})
	public signupIpVpnAction: SignupIpAction;

	@Column('varchar', {
		length: 16,
		default: 'requireApproval',
	})
	public signupIpDatacenterAction: SignupIpAction;

	@Column('varchar', {
		length: 16,
		default: 'allow',
	})
	public signupIpIcloudRelayAction: SignupIpAction;

	@Column('varchar', {
		length: 32,
		default: 'bypassGeoAndVpn',
	})
	public signupIpInviteBypassMode: SignupIpInviteBypassMode;

	@Column('varchar', {
		length: 32,
		array: true,
		default: '{ticket}',
	})
	public signupIpInviteBypassTargets: SignupIpInviteBypassTarget[];

	@Column('varchar', {
		length: 64,
		array: true,
		default: '{}',
	})
	public signupIpAllowlistCidrs: string[];

	@Column('bigint', {
		array: true,
		default: '{}',
		transformer: {
			to: (value: number[]) => value,
			from: (value: Array<string | number>) => value.map(v => Number(v)),
		},
	})
	public signupIpAllowlistAsns: number[];

	@Column('integer', {
		default: 30,
	})
	public signupIpLogRetentionDays: number;

	@Column('boolean', {
		default: false,
	})
	public emailWhitelist: boolean;

	/**
	 * 署名の無い ActivityPub の取得リクエストを拒否するか (アカウントと公開鍵の取得は除く)
	 */
	@Column('boolean', {
		default: false,
	})
	public requireSignedApFetch: boolean;

	/**
	 * まだやり取りしたことのない(インスタンス登録されていない)ホストからの署名でも、
	 * 署名者のアカウントを取得して検証するか。
	 * 無効の場合、未登録ホストの署名者は匿名アクセスとして扱う (fail-closed)。
	 */
	@Column('boolean', {
		default: false,
	})
	public allowUnregisteredApSignerVerification: boolean;

	/**
	 * プロキシアカウントがリモートユーザーを新たにフォローする条件。
	 * always: 常にフォローする (本家と同じ動作)
	 * skipIfFollowed: ローカルのフォロワーがいない場合のみフォローする
	 * disabled: 新たにはフォローしない (既存のフォローは解除されない)
	 */
	@Column('varchar', {
		length: 32,
		default: 'skipIfFollowed',
	})
	public proxyAccountFollowMode: 'always' | 'skipIfFollowed' | 'disabled';

	@anonymousAccessFlagColumn()
	public allowAnonymousStats: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousFederationUsers: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousReplies: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousFederationInstances: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousOnlineUsersCount: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousFederationStats: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousRenotes: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousChartActiveUsers: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousChartApRequest: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousChartDrive: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousChartFederation: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousChartInstance: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousChartNotes: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousChartUsers: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousShowInstance: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousQuotes: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousFeatured: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousLocalTimeline: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousReactions: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousNotes: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousGlobalTimeline: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousUserNotes: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousNoteSearch: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousNoteSearchByTag: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousNoteConversation: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousNoteClips: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousUserShow: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousUserSearch: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousUserSearchByUsernameAndHost: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousPinnedUsers: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousHashtagSearch: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousHashtagShow: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousHashtagTrend: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousHashtagUsers: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousHashtagList: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousPagesShow: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousPagesFeatured: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousClipsShow: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousClipsNotes: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousChannelsShow: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousChannelsSearch: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousChannelsFeatured: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousFlashShow: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousFlashSearch: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousGalleryPostsShow: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousUserListsShow: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousUserListMemberships: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousFrequentlyRepliedUsers: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousReversiGames: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousReversiShowGame: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousBubbleGameRanking: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousRoleShow: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousRoleUsers: boolean;

	@Column('varchar', {
		length: 1024,
		array: true,
		default: '{}',
	})
	public customSplashText: string[];

	@Column('text', {
		nullable: true,
	})
	public offlinePageConfig: string | null;

	@Column('boolean', {
		default: true,
	})
	public blockMentionsFromUnfamiliarRemoteUsers: boolean;

	@Column('integer', {
		default: 5,
	})
	public validateMinimumUsernameLength: number;

	@Column('boolean', {
		default: false,
	})
	public useHanaEntrance: boolean;

	@Column('varchar', {
		length: 32,
		default: '#fd709a',
	})
	public hanaThemeColor: string;

	@Column('varchar', {
		length: 32,
		default: '#f77062',
	})
	public hanaThemeAltColor: string;

	@Column('float', {
		default: 0.2,
	})
	public hanaThemeWeakOpacity: number;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public hanaModeIcon: string | null;

	@Column('integer', {
		default: 128,
	})
	public hanaModeIconSize: number;

	@Column('integer', {
		default: 50,
	})
	public hanaModeIconRadius: number;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public hanaModeBackground: string | null;

	/**
	 * アカウント作成の段階でデフォルトでフォローしているユーザー（あとから解除可能）
	 */
	@Column('varchar', {
		length: 1024, array: true, default: '{}',
	})
	public defaultFollowedUsers: string[];

	/**
	 * デフォルトでフォローしていて、フォロー解除・ブロック・ミュートができないユーザー
	 */
	@Column('varchar', {
		length: 1024, array: true, default: '{}',
	})
	public forciblyFollowedUsers: string[];

	@Column('boolean', {
		default: false,
	})
	public deeplFreeMode: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public deeplFreeInstance: string | null;

	@Column('boolean', {
		default: false,
	})
	public enableCpuModel: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public customCpuModel: string | null;

	@Column('boolean', {
		default: false,
	})
	public enableCpuCore: boolean;

	@Column('integer', {
		nullable: true,
	})
	public customCpuCore: number | null;

	@Column('boolean', {
		default: false,
	})
	public enableMemTotal: boolean;

	@Column('integer', {
		nullable: true,
	})
	public customMemTotal: number | null;

	@Column('boolean', {
		default: false,
	})
	public enableFsTotal: boolean;

	@Column('integer', {
		nullable: true,
	})
	public customFsTotal: number | null;

	@Column('integer', {
		default: 0,
	})
	public secondsPerSignup: number;

	/**
	 * 固定招待コード。任意の文字列で、発行・消費される通常の招待コード
	 * (registration_tickets) とは異なり回数無制限で使い放題。
	 * NULL のときは無効。比較は厳密一致。
	 */
	@Column('varchar', {
		length: 128,
		nullable: true,
	})
	public fixedInviteCode: string | null;

	/**
	 * 固定招待コードで登録したユーザーに自動付与するロールのID一覧。
	 */
	@Column('varchar', {
		length: 128,
		array: true,
		default: '{}',
	})
	public fixedInviteCodeRoleIds: string[];

	/**
	 * 登録用の合言葉。利用規約等を読んだかどうかを確認する用途の
	 * 固定パスフレーズ。NULL のときは無効。
	 * 比較は normalizeSignupPassphrase() による正規化付き。
	 */
	@Column('varchar', {
		length: 256,
		nullable: true,
	})
	public signupPassphrase: string | null;

	@Column('boolean', {
		default: false,
	})
	public entranceShowTimeLine: boolean;

	@Column('boolean', {
		default: false,
	})
	public entranceShowFeatured: boolean;

	@Column('boolean', {
		default: false,
	})
	public entranceShowEmojis: boolean;

	@Column('varchar', {
		length: 1024,
		array: true,
		default: '{👍,❤,😆,🎉,🍮}',
	})
	public entranceSelectEmojis: string[];

	@Column('boolean', {
		default: false,
	})
	public entranceShowStats: boolean;

	@Column('boolean', {
		default: false,
	})
	public entranceShowFederation: boolean;

	@Column('boolean', {
		default: true,
	})
	public entranceShowDashboard: boolean;

	@Column('boolean', {
		default: true,
	})
	public entranceShowSignup: boolean;

	@Column('boolean', {
		default: true,
	})
	public entranceShowAnotherInstance: boolean;

	@Column('boolean', {
		default: true,
	})
	public entranceShowSignin: boolean;

	@Column('integer', {
		default: 120,
	})
	public entranceMarginLeft: number;

	@Column('integer', {
		default: 0,
	})
	public entranceMarginRight: number;

	@Column('integer', {
		default: 0,
	})
	public entranceMarginTop: number;

	@Column('integer', {
		default: 0,
	})
	public entranceMarginBottom: number;

	@Column('boolean', {
		default: false,
	})
	public serverOpenAIEnabled: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public serverOpenAIApiKey: string | null;

	@Column('varchar', {
		length: 512,
		nullable: true,
	})
	public serverOpenAIBaseURL: string | null;

	@Column('integer', {
		default: 12,
	})
	public llmUsageRetentionMonths: number;

	@Column('timestamp with time zone', {
		default: () => 'now()',
	})
	public llmUsageStartedAt: Date;

	/**
	 * サーバー提供 LLM の接続先 ID を計算するための非公開の鍵 (API で公開しない)
	 */
	@Column('varchar', {
		length: 64,
		nullable: true,
	})
	public serverOpenAIDestinationKey: string | null;

	@Column('varchar', {
		length: 512,
		default: 'gpt-4o-mini',
		nullable: false,
	})
	public serverOpenAIModels: string;

	@Column('double precision', {
		nullable: true,
	})
	public serverOpenAITemperature: number | null;

	@Column('integer', {
		nullable: true,
	})
	public serverOpenAIMaxTokens: number | null;

	@Column('double precision', {
		nullable: true,
	})
	public serverOpenAITopP: number | null;

	@Column('varchar', {
		length: 64,
		nullable: true,
	})
	public serverOpenAIReasoningEffort: string | null;

	@Column('varchar', {
		length: 8192,
		nullable: true,
	})
	public serverOpenAIExtraParams: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public customCursorUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public customCursorPointerUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public customCursorTextUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public customCursorProgressUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public customCursorWaitUrl: string | null;

	@Column('boolean', {
		default: true,
	})
	public enableContactForm: boolean;

	@Column('integer', {
		default: 3,
	})
	public contactFormLimit: number;

	@Column('boolean', {
		default: false,
	})
	public contactFormRequireAuth: boolean;

	@Column('jsonb', {
		default: [],
	})
	public contactFormCategories: ContactFormCategory[];
}

export interface ContactFormCategory {
	key: string; // カテゴリキー (例: 'bug_report', 'feature_request')
	text: string; // 表示テキスト (例: 'バグ報告', 'Bug Report')
	enabled: boolean; // 有効/無効フラグ
	order: number; // 表示順序
	isDefault: boolean; // デフォルトカテゴリフラグ
}

export type SoftwareSuspension = {
	software: string,
	versionRange: string,
};
