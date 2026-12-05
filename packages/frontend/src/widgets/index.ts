/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent } from 'vue';
import type { App } from 'vue';

export default function(app: App) {
	app.component('WidgetProfile', defineAsyncComponent(() => import('@/widgets/WidgetProfile.vue')));
	app.component('WidgetInstanceInfo', defineAsyncComponent(() => import('@/widgets/WidgetInstanceInfo.vue')));
	app.component('WidgetMemo', defineAsyncComponent(() => import('@/widgets/WidgetMemo.vue')));
	app.component('WidgetNotifications', defineAsyncComponent(() => import('@/widgets/WidgetNotifications.vue')));
	app.component('WidgetTimeline', defineAsyncComponent(() => import('@/widgets/WidgetTimeline.vue')));
	app.component('WidgetCalendar', defineAsyncComponent(() => import('@/widgets/WidgetCalendar.vue')));
	app.component('WidgetRss', defineAsyncComponent(() => import('@/widgets/WidgetRss.vue')));
	app.component('WidgetRssTicker', defineAsyncComponent(() => import('@/widgets/WidgetRssTicker.vue')));
	app.component('WidgetTrends', defineAsyncComponent(() => import('@/widgets/WidgetTrends.vue')));
	app.component('WidgetClock', defineAsyncComponent(() => import('@/widgets/WidgetClock.vue')));
	app.component('WidgetActivity', defineAsyncComponent(() => import('@/widgets/WidgetActivity.vue')));
	app.component('WidgetPhotos', defineAsyncComponent(() => import('@/widgets/WidgetPhotos.vue')));
	app.component('WidgetDigitalClock', defineAsyncComponent(() => import('@/widgets/WidgetDigitalClock.vue')));
	app.component('WidgetUnixClock', defineAsyncComponent(() => import('@/widgets/WidgetUnixClock.vue')));
	app.component('WidgetFederation', defineAsyncComponent(() => import('@/widgets/WidgetFederation.vue')));
	app.component('WidgetPostForm', defineAsyncComponent(() => import('@/widgets/WidgetPostForm.vue')));
	app.component('WidgetSlideshow', defineAsyncComponent(() => import('@/widgets/WidgetSlideshow.vue')));
	app.component('WidgetServerMetric', defineAsyncComponent(() => import('@/widgets/server-metric/index.vue')));
	app.component('WidgetOnlineUsers', defineAsyncComponent(() => import('@/widgets/WidgetOnlineUsers.vue')));
	app.component('WidgetJobQueue', defineAsyncComponent(() => import('@/widgets/WidgetJobQueue.vue')));
	app.component('WidgetInstanceCloud', defineAsyncComponent(() => import('@/widgets/WidgetInstanceCloud.vue')));
	app.component('WidgetButton', defineAsyncComponent(() => import('@/widgets/WidgetButton.vue')));
	app.component('WidgetAiscript', defineAsyncComponent(() => import('@/widgets/WidgetAiscript.vue')));
	app.component('WidgetAiscriptApp', defineAsyncComponent(() => import('@/widgets/WidgetAiscriptApp.vue')));
	app.component('WidgetAichan', defineAsyncComponent(() => import('@/widgets/WidgetAichan.vue')));
	app.component('WidgetUserList', defineAsyncComponent(() => import('@/widgets/WidgetUserList.vue')));
	app.component('WidgetClicker', defineAsyncComponent(() => import('@/widgets/WidgetClicker.vue')));
	app.component('WidgetBirthdayFollowings', defineAsyncComponent(() => import('@/widgets/WidgetBirthdayFollowings.vue')));
	app.component('WidgetChat', defineAsyncComponent(() => import('@/widgets/WidgetChat.vue')));
	app.component('WidgetListenBrainz', defineAsyncComponent(() => import('@tempura/frontend/widgets/WidgetListenBrainz.vue')));
	app.component('WidgetWeather', defineAsyncComponent(() => import('@tempura/frontend/widgets/WidgetWeather.vue')));
	app.component('WidgetNestedWidget', defineAsyncComponent(() => import('@tempura/frontend/widgets/WidgetNestedWidget.vue')));
	app.component('WidgetEarthQuake', defineAsyncComponent(() => import('@tempura/frontend/widgets/WidgetEarthQuake.vue')));
	app.component('WidgetFederationJobQueue', defineAsyncComponent(() => import('@tempura/frontend/widgets/WidgetFederationJobQueue.vue')));
	app.component('WidgetTlDigest', defineAsyncComponent(() => import('@tempura/frontend/widgets/WidgetTlDigest.vue')));
}

// 連合関連のウィジェット（連合無効時に隠す）
export const federationWidgets = [
	'federation',
	'instanceCloud',
] as const;

// Misskey Tempura 独自のウィジェット
export const tempuraWidgets = [
	'listenBrainz',
	'weather',
	'nestedWidget',
	'earthQuake',
	'federationJobQueue',
	'tlDigest',
] as const;

export const widgets = [
	'profile',
	'instanceInfo',
	'memo',
	'notifications',
	'timeline',
	'calendar',
	'rss',
	'rssTicker',
	'trends',
	'clock',
	'activity',
	'photos',
	'digitalClock',
	'unixClock',
	'postForm',
	'slideshow',
	'serverMetric',
	'onlineUsers',
	'jobQueue',
	'button',
	'aiscript',
	'aiscriptApp',
	'aichan',
	'userList',
	'clicker',
	'birthdayFollowings',
	'chat',
	...federationWidgets,
	...tempuraWidgets,
] as const;

export type WidgetName = typeof widgets[number];
