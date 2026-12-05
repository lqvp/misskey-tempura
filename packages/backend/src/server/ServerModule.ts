/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Module } from '@nestjs/common';
import { EndpointsModule } from '@/server/api/EndpointsModule.js';
import { CoreModule } from '@/core/CoreModule.js';
import { ApiCallService } from '@/server/api/ApiCallService.js';
import { FileServerService } from '@/server/FileServerService.js';
import { HealthServerService } from '@/server/HealthServerService.js';
import { NodeinfoServerService } from '@/server/NodeinfoServerService.js';
import { ServerService } from '@/server/ServerService.js';
import { WellKnownServerService } from '@/server/WellKnownServerService.js';
import { GetterService } from '@/server/api/GetterService.js';
import { ActivityPubServerService } from '@/server/ActivityPubServerService.js';
import { ApiLoggerService } from '@/server/api/ApiLoggerService.js';
import { ApiServerService } from '@/server/api/ApiServerService.js';
import { AuthenticateService } from '@/server/api/AuthenticateService.js';
import { LoginChallengeService } from '@tempura/backend/server/api/LoginChallengeService.js';
import { RateLimiterService } from '@/server/api/RateLimiterService.js';
import { SigninApiService } from '@/server/api/SigninApiService.js';
import { SigninService } from '@/server/api/SigninService.js';
import { SignupApiService } from '@/server/api/SignupApiService.js';
import { SignupInvitationService } from '@tempura/backend/features/security-signup/signup/SignupInvitationService.js';
import { SignupNotificationService } from '@tempura/backend/features/security-signup/signup/SignupNotificationService.js';
import { SignupSlotService } from '@tempura/backend/features/security-signup/signup/SignupSlotService.js';
import { SignupUsecaseService } from '@tempura/backend/features/security-signup/signup/SignupUsecaseService.js';
import { StreamingApiServerService } from '@/server/api/StreamingApiServerService.js';
import { OpenApiServerService } from '@/server/api/openapi/OpenApiServerService.js';
import { ClientServerService } from '@/server/web/ClientServerService.js';
import { HtmlTemplateService } from '@/server/web/HtmlTemplateService.js';
import { FeedService } from '@/server/web/FeedService.js';
import { UrlPreviewService } from '@/server/web/UrlPreviewService.js';
import { ClientLoggerService } from '@/server/web/ClientLoggerService.js';
import { OAuth2ProviderService } from '@/server/oauth/OAuth2ProviderService.js';

import MainStreamConnection from '@/server/api/stream/Connection.js';
import { MainChannel } from '@/server/api/stream/channels/main.js';
import { AdminChannel } from '@/server/api/stream/channels/admin.js';
import { AntennaChannel } from '@/server/api/stream/channels/antenna.js';
import { ChannelChannel } from '@/server/api/stream/channels/channel.js';
import { ClipChannel } from '@/server/api/stream/channels/clip.js';
import { DriveChannel } from '@/server/api/stream/channels/drive.js';
import { GlobalTimelineChannel } from '@/server/api/stream/channels/global-timeline.js';
import { HashtagChannel } from '@/server/api/stream/channels/hashtag.js';
import { HomeTimelineChannel } from '@/server/api/stream/channels/home-timeline.js';
import { HybridTimelineChannel } from '@/server/api/stream/channels/hybrid-timeline.js';
import { LocalTimelineChannel } from '@/server/api/stream/channels/local-timeline.js';
import { QueueStatsChannel } from '@/server/api/stream/channels/queue-stats.js';
import { ServerStatsChannel } from '@/server/api/stream/channels/server-stats.js';
import { UserListChannel } from '@/server/api/stream/channels/user-list.js';
import { RoleTimelineChannel } from '@/server/api/stream/channels/role-timeline.js';
import { ChatUserChannel } from '@/server/api/stream/channels/chat-user.js';
import { ChatRoomChannel } from '@/server/api/stream/channels/chat-room.js';
import { ReversiChannel } from '@/server/api/stream/channels/reversi.js';
import { ReversiGameChannel } from '@/server/api/stream/channels/reversi-game.js';
import { NoteStreamingHidingService } from '@/server/api/stream/NoteStreamingHidingService.js';
import { SigninWithPasskeyApiService } from '@/server/api/SigninWithPasskeyApiService.js';

@Module({
	imports: [
		EndpointsModule,
		CoreModule,
	],
	providers: [
		ClientServerService,
		ClientLoggerService,
		HtmlTemplateService,
		FeedService,
		HealthServerService,
		UrlPreviewService,
		ActivityPubServerService,
		FileServerService,
		NodeinfoServerService,
		ServerService,
		WellKnownServerService,
		GetterService,
		MainStreamConnection,
		ApiCallService,
		ApiLoggerService,
		ApiServerService,
		AuthenticateService,
		LoginChallengeService,
		RateLimiterService,
		SigninApiService,
		SigninWithPasskeyApiService,
		SigninService,
		SignupApiService,
		SignupInvitationService,
		SignupNotificationService,
		SignupSlotService,
		SignupUsecaseService,
		StreamingApiServerService,
		MainChannel,
		AdminChannel,
		AntennaChannel,
		ChannelChannel,
		ClipChannel,
		DriveChannel,
		GlobalTimelineChannel,
		HashtagChannel,
		RoleTimelineChannel,
		ChatUserChannel,
		ChatRoomChannel,
		ReversiChannel,
		ReversiGameChannel,
		HomeTimelineChannel,
		HybridTimelineChannel,
		LocalTimelineChannel,
		QueueStatsChannel,
		ServerStatsChannel,
		UserListChannel,
		NoteStreamingHidingService,
		OpenApiServerService,
		OAuth2ProviderService,
	],
	exports: [
		ServerService,
	],
})
export class ServerModule {}
